package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Publisher is the pub/sub side of Redis (quote:{SYM}, index:{CODE}).
type Publisher interface {
	Publish(ctx context.Context, channel string, payload []byte) error
}

// Writer persists drained state as hm_rt and publishes it.
type Writer struct {
	DB  *pgxpool.Pool
	Pub Publisher
}

const upsertQuote = `INSERT INTO mkt.quotes_snapshot
	(symbol, ts, last, ref, ceil, floor, bid, ask, bid_v, ask_v, total_v, total_val, foreign_buy, foreign_sell, open, high, low, last_v, source)
	VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'dnse')
	ON CONFLICT (symbol) DO UPDATE SET ts=GREATEST(mkt.quotes_snapshot.ts, excluded.ts), last=excluded.last,
	ref=excluded.ref, ceil=excluded.ceil, floor=excluded.floor, bid=excluded.bid, ask=excluded.ask,
	bid_v=excluded.bid_v, ask_v=excluded.ask_v, total_v=excluded.total_v, total_val=excluded.total_val,
	foreign_buy=excluded.foreign_buy, foreign_sell=excluded.foreign_sell, open=excluded.open,
	high=excluded.high, low=excluded.low, last_v=excluded.last_v, source=excluded.source`

const upsertIndex = `INSERT INTO mkt.index_snapshot (code, ts, value, change, pct, total_v, total_val, adv, dec, unch)
	VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
	ON CONFLICT (code) DO UPDATE SET ts=excluded.ts, value=excluded.value, change=excluded.change, pct=excluded.pct,
	total_v=excluded.total_v, total_val=excluded.total_val, adv=excluded.adv, dec=excluded.dec, unch=excluded.unch
	WHERE mkt.index_snapshot.ts <= excluded.ts`

const upsertBar = `INSERT INTO mkt.ohlcv_1m (symbol, ts, o, h, l, c, v) VALUES ($1,$2,$3,$4,$5,$6,$7)
	ON CONFLICT (symbol, ts) DO UPDATE SET o=excluded.o, h=excluded.h, l=excluded.l, c=excluded.c, v=excluded.v`

func split(ls []Level) (p, v []int64) {
	p, v = make([]int64, len(ls)), make([]int64, len(ls))
	for i, l := range ls {
		p[i], v[i] = l.P, l.V
	}
	return p, v
}

// Flush writes one batch in a transaction, then publishes the same items.
func (w *Writer) Flush(ctx context.Context, quotes []Quote, indices []IndexTick, bars []Bar) error {
	if len(quotes)+len(indices)+len(bars) == 0 {
		return nil
	}
	now := time.Now().UTC()
	b := &pgx.Batch{}
	for _, q := range quotes {
		ts := q.TS
		if ts.IsZero() {
			ts = now // secdef-only quote (before the first trade)
		}
		bp, bv := split(q.Bid)
		ap, av := split(q.Ask)
		b.Queue(upsertQuote, q.Symbol, ts, q.Last, q.Ref, q.Ceil, q.Floor, bp, ap, bv, av,
			q.Vol, q.Val, q.FBuy, q.FSell, q.Open, q.High, q.Low, q.LastVol)
	}
	for _, ix := range indices {
		ts := ix.Time
		if ts.IsZero() {
			ts = now
		}
		b.Queue(upsertIndex, ix.Code, ts, ix.Value, ix.Change, float32(ix.Pct), ix.TotalVol, ix.TotalVal, ix.Adv, ix.Dec, ix.Unch)
	}
	for _, bar := range bars {
		b.Queue(upsertBar, bar.Symbol, bar.Start, bar.O, bar.H, bar.L, bar.C, bar.V)
	}
	err := pgx.BeginFunc(ctx, w.DB, func(tx pgx.Tx) error { return tx.SendBatch(ctx, b).Close() })
	if err != nil {
		return err
	}
	if w.Pub == nil {
		return nil
	}
	if perr := w.publish(ctx, quotes, indices); perr != nil {
		return &PublishError{Err: perr}
	}
	return nil
}

// PublishError means the database write committed but Redis publish failed:
// nothing to retry in the DB; the next tick publishes fresh values.
type PublishError struct{ Err error }

func (e *PublishError) Error() string { return "publish: " + e.Err.Error() }
func (e *PublishError) Unwrap() error { return e.Err }

func (w *Writer) publish(ctx context.Context, quotes []Quote, indices []IndexTick) error {
	var perr error
	for _, q := range quotes {
		p, _ := json.Marshal(q.Wire())
		perr = errors.Join(perr, w.Pub.Publish(ctx, "quote:"+q.Symbol, p))
	}
	for _, ix := range indices {
		p, _ := json.Marshal(ix.Wire())
		perr = errors.Join(perr, w.Pub.Publish(ctx, "index:"+ix.Code, p))
	}
	return perr
}

// Health appends one provider_health row (provider dnse, endpoint ws|rest).
func (w *Writer) Health(ctx context.Context, endpoint, state string, ts time.Time) error {
	_, err := w.DB.Exec(ctx, `INSERT INTO mkt.provider_health (provider, endpoint, ts, state) VALUES ('dnse',$1,$2,$3)
		ON CONFLICT (provider, endpoint, ts) DO UPDATE SET state=excluded.state`, endpoint, ts.UTC().Truncate(time.Second), state)
	return err
}

// Load reads the snapshot rows written since `since`, to seed State after a restart
// so that the first partial event does not blank the other fields.
func (w *Writer) Load(ctx context.Context, since time.Time) ([]Quote, error) {
	rows, err := w.DB.Query(ctx, `SELECT symbol, ts, last, ref, ceil, floor, bid, ask, bid_v, ask_v, total_v, total_val,
		foreign_buy, foreign_sell, COALESCE(open,0), COALESCE(high,0), COALESCE(low,0), last_v
		FROM mkt.quotes_snapshot WHERE ts >= $1`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Quote
	for rows.Next() {
		var q Quote
		var bp, ap, bv, av []int64
		if err := rows.Scan(&q.Symbol, &q.TS, &q.Last, &q.Ref, &q.Ceil, &q.Floor, &bp, &ap, &bv, &av, &q.Vol, &q.Val,
			&q.FBuy, &q.FSell, &q.Open, &q.High, &q.Low, &q.LastVol); err != nil {
			return nil, err
		}
		q.Bid, q.Ask = join(bp, bv), join(ap, av)
		out = append(out, q)
	}
	return out, rows.Err()
}

func join(p, v []int64) []Level {
	if len(p) == 0 {
		return nil
	}
	out := make([]Level, 0, len(p))
	for i := range p {
		var vol int64
		if i < len(v) {
			vol = v[i]
		}
		out = append(out, Level{P: p[i], V: vol})
	}
	return out
}

// Seed installs quotes loaded from the database without marking them dirty.
func (s *State) Seed(qs []Quote) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, q := range qs {
		c := q
		c.tradeAt = q.TS // the seeded day: a trade from a later day resets the totals
		s.quotes[q.Symbol] = &c
	}
}
