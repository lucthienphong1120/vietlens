package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
)

// Redis keys shared by ingest-rt and the gateway hub (docs/13 D2).
const (
	keyDemand = "rt:demand" // ZSET symbol → unix seconds last watched
	keyStatus = "rt:status" // JSON FeedStatus, TTL statusTTL
	statusTTL = 30 * time.Second
)

// FeedStatus is what ingest-rt reports about the feed every few seconds.
type FeedStatus struct {
	State   string    `json:"state"` // ws | poll | down | idle (outside the run window)
	Session Session   `json:"session"`
	TS      time.Time `json:"ts"` // latest market event seen
}

// BrokerMsg is one pub/sub message.
type BrokerMsg struct {
	Channel string
	Payload []byte
}

// Broker is what the hub needs from Redis.
type Broker interface {
	Subscribe(ctx context.Context) (<-chan BrokerMsg, error)
	ReportDemand(ctx context.Context, symbols []string, at time.Time) error
	Status(ctx context.Context) (FeedStatus, error)
	// ConsumeToken marks a WS jti as used; false means it was already replayed.
	ConsumeToken(ctx context.Context, jti string, ttl time.Duration) (bool, error)
}

// RedisBroker implements Broker for the hub and Publisher plus the demand and
// status side for ingest-rt.
type RedisBroker struct {
	R       *redis.Client
	dropped atomic.Int64
}

func NewRedisBroker(url string) (*RedisBroker, error) {
	opt, err := redis.ParseURL(url)
	if err != nil {
		return nil, err
	}
	return &RedisBroker{R: redis.NewClient(opt)}, nil
}

func (b *RedisBroker) Close() error { return b.R.Close() }

func (b *RedisBroker) Publish(ctx context.Context, ch string, p []byte) error {
	return b.R.Publish(ctx, ch, p).Err()
}

// Subscribe follows quote:* and index:*; the channel closes when ctx ends.
func (b *RedisBroker) Subscribe(ctx context.Context) (<-chan BrokerMsg, error) {
	ps := b.R.PSubscribe(ctx, "quote:*", "index:*")
	if _, err := ps.Receive(ctx); err != nil {
		_ = ps.Close()
		return nil, err
	}
	out := make(chan BrokerMsg, 1024)
	go func() {
		defer close(out)
		defer ps.Close()
		in := ps.Channel()
		for {
			select {
			case <-ctx.Done():
				return
			case m, ok := <-in:
				if !ok {
					return
				}
				select {
				case out <- BrokerMsg{Channel: m.Channel, Payload: []byte(m.Payload)}:
				default: // never block the Redis reader; the next tick supersedes this one
					if n := b.dropped.Add(1); n%1000 == 1 {
						slog.Warn("hub: broker buffer full, dropping messages", "dropped_total", n)
					}
				}
			}
		}
	}()
	return out, nil
}

func (b *RedisBroker) ReportDemand(ctx context.Context, symbols []string, at time.Time) error {
	if len(symbols) == 0 {
		return nil
	}
	zs := make([]redis.Z, len(symbols))
	for i, s := range symbols {
		zs[i] = redis.Z{Score: float64(at.Unix()), Member: s}
	}
	return b.R.ZAdd(ctx, keyDemand, zs...).Err()
}

// Demand returns symbols watched since `since`, most recent first, and prunes older ones.
func (b *RedisBroker) Demand(ctx context.Context, since time.Time, limit int64) ([]string, error) {
	_ = b.R.ZRemRangeByScore(ctx, keyDemand, "-inf", "("+strconv.FormatInt(since.Unix(), 10)).Err()
	return b.R.ZRevRangeByScore(ctx, keyDemand, &redis.ZRangeBy{
		Min: strconv.FormatInt(since.Unix(), 10), Max: "+inf", Count: limit,
	}).Result()
}

func (b *RedisBroker) SetStatus(ctx context.Context, st FeedStatus) error {
	p, _ := json.Marshal(st)
	return b.R.Set(ctx, keyStatus, p, statusTTL).Err()
}

// Status is the zero FeedStatus when ingest-rt has not reported recently.
func (b *RedisBroker) Status(ctx context.Context) (FeedStatus, error) {
	p, err := b.R.Get(ctx, keyStatus).Bytes()
	if errors.Is(err, redis.Nil) {
		return FeedStatus{}, nil
	}
	if err != nil {
		return FeedStatus{}, err
	}
	var st FeedStatus
	return st, json.Unmarshal(p, &st)
}

func (b *RedisBroker) ConsumeToken(ctx context.Context, jti string, ttl time.Duration) (bool, error) {
	if jti == "" || ttl <= 0 {
		return false, nil
	}
	return b.R.SetNX(ctx, "ws:jti:"+jti, "1", ttl).Result()
}
