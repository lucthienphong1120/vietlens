// Command ingest-rt keeps DNSE LightSpeed V2 streams open during trading hours,
// merges ticks into mkt.quotes_snapshot / index_snapshot / ohlcv_1m (role hm_rt)
// and publishes quote:{SYM} / index:{CODE} on Redis for the gateway hub
// (docs/13-mvp-plan.md D1/D2, docs/08 §1.4). It serves no user HTTP.
//
//	RT_DATABASE_URL=… REDIS_URL=… DNSE_API_KEY=… DNSE_API_SECRET=… go run ./cmd/ingest-rt
//
// Symbols: the five indices and VN30 always, then symbols viewers watch (the hub
// writes rt:demand) up to the stream capacity; the rest, and everything while the
// stream is down for 30 s, is polled over REST. Outside 08:45–15:15 on trading
// days the streams are closed and the last snapshot stays as is.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/horsemoon/gateway/internal/realtime"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil)).With("svc", "ingest-rt")
	if err := run(log); err != nil {
		log.Error("exit", "err", err)
		os.Exit(1)
	}
}

func envInt(k string, def int) int {
	if v, err := strconv.Atoi(os.Getenv(k)); err == nil && v > 0 {
		return v
	}
	return def
}

type app struct {
	log     *slog.Logger
	db      *pgxpool.Pool
	broker  *realtime.RedisBroker
	state   *realtime.State
	writer  *realtime.Writer
	poller  *realtime.Poller
	pool    *realtime.Pool
	base    []string
	listed  map[string]bool // mkt.symbols: viewer demand is checked against it
	cal     map[string]bool
	started time.Time
	pubErrs atomic.Int64
}

func run(log *slog.Logger) error {
	dbURL, redisURL := os.Getenv("RT_DATABASE_URL"), os.Getenv("REDIS_URL")
	key, secret := os.Getenv("DNSE_API_KEY"), os.Getenv("DNSE_API_SECRET")
	if dbURL == "" || redisURL == "" || key == "" || secret == "" {
		return errors.New("RT_DATABASE_URL, REDIS_URL, DNSE_API_KEY and DNSE_API_SECRET are required")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := db.Ping(ctx); err != nil {
		return fmt.Errorf("database: %w", err)
	}
	broker, err := realtime.NewRedisBroker(redisURL)
	if err != nil {
		return err
	}
	defer broker.Close()
	if err := broker.R.Ping(ctx).Err(); err != nil {
		return fmt.Errorf("redis: %w", err)
	}

	a := &app{log: log, db: db, broker: broker, state: realtime.NewState(), started: time.Now()}
	a.writer = &realtime.Writer{DB: db, Pub: broker}
	rest := realtime.NewREST(key, secret)
	if v, err := strconv.ParseFloat(os.Getenv("RT_REST_RPS"), 64); err == nil && v > 0 {
		rest.Limit = v
	}
	a.poller = &realtime.Poller{REST: rest, Emit: a.state.Apply}
	a.pool = realtime.NewPool(realtime.PoolConfig{
		Key: key, Secret: secret,
		PerConn:  envInt("RT_PER_CONN", 200),
		MaxConns: envInt("RT_MAX_CONNS", 10),
	}, a.state.Apply, log)

	if err := a.loadReference(ctx); err != nil {
		return err
	}
	seed, err := a.writer.Load(ctx, time.Time{})
	if err != nil {
		return fmt.Errorf("load snapshot: %w", err)
	}
	a.state.Seed(seed)
	if now := time.Now(); realtime.InRunWindow(now, realtime.TradingDay(now, a.cal)) {
		a.state.SetDayStart(now) // restart in session: REST look-backs must not bring back yesterday
	}
	log.Info("starting", "base", len(a.base), "seeded", len(seed), "capacity", a.pool.Capacity())

	// Bootstrap over REST so the board has the last snapshot even before (or
	// without) a trading session; zero results is a failed start.
	if err := a.bootstrap(ctx, a.base); err != nil {
		return err
	}
	if err := a.flush(ctx); err != nil {
		return err
	}

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		t := time.NewTicker(time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				if err := a.flush(context.Background()); err != nil { // last partial bars and quotes
					log.Error("final flush", "err", err)
				}
				return
			case <-t.C:
				if err := a.flush(ctx); err != nil && ctx.Err() == nil {
					log.Error("flush", "err", err)
				}
			}
		}
	}()
	a.control(ctx)
	wg.Wait()
	log.Info("stopped")
	return nil
}

func (a *app) loadReference(ctx context.Context) error {
	rows, err := a.db.Query(ctx, `SELECT symbol FROM mkt.symbols WHERE is_vn30 ORDER BY symbol`)
	if err != nil {
		return fmt.Errorf("vn30: %w", err)
	}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			rows.Close()
			return err
		}
		a.base = append(a.base, s)
	}
	rows.Close()
	if len(a.base) == 0 {
		return errors.New("mkt.symbols has no VN30 members: run the ingest (workstream A) first")
	}
	if err := a.loadListed(ctx); err != nil {
		return err
	}
	return a.loadCalendar(ctx)
}

func (a *app) loadListed(ctx context.Context) error {
	rows, err := a.db.Query(ctx, `SELECT symbol FROM mkt.symbols WHERE status = 'listed'`)
	if err != nil {
		return fmt.Errorf("symbols: %w", err)
	}
	defer rows.Close()
	listed := map[string]bool{}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return err
		}
		listed[s] = true
	}
	a.listed = listed
	return rows.Err()
}

func (a *app) loadCalendar(ctx context.Context) error {
	rows, err := a.db.Query(ctx, `SELECT d::text, is_trading FROM mkt.trading_calendar
		WHERE d BETWEEN current_date - 7 AND current_date + 14`)
	if err != nil {
		return fmt.Errorf("calendar: %w", err)
	}
	defer rows.Close()
	cal := map[string]bool{}
	for rows.Next() {
		var d string
		var ok bool
		if err := rows.Scan(&d, &ok); err != nil {
			return err
		}
		cal[d] = ok
	}
	a.cal = cal
	return rows.Err()
}

func (a *app) bootstrap(ctx context.Context, symbols []string) error {
	now := time.Now()
	ni, ierr := a.poller.Indices(ctx, now)
	ns, serr := a.poller.Once(ctx, symbols, true, now)
	a.log.Info("bootstrap", "indices", ni, "symbols", ns, "of", len(symbols))
	if ni == 0 && ns == 0 {
		return fmt.Errorf("bootstrap got no data: %w", errors.Join(ierr, serr))
	}
	return nil
}

// startPool runs the stream pool until the returned cancel is called; done closes after it stops.
func (a *app) startPool(ctx context.Context) (context.CancelFunc, chan struct{}) {
	pctx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { defer close(done); _ = a.pool.Run(pctx) }()
	return cancel, done
}

// flush writes what changed; on failure the drained items go back to the state so
// the next tick retries them (a closing trade must not be lost to a DB blip).
func (a *app) flush(ctx context.Context) error {
	q, ix, bars := a.state.Drain()
	err := a.writer.Flush(ctx, q, ix, bars)
	var pe *realtime.PublishError
	switch {
	case err == nil:
		return nil
	case errors.As(err, &pe):
		// Committed to the DB; only Redis failed. Do not rewrite the DB; the next change republishes.
		if a.pubErrs.Add(1)%60 == 1 {
			return fmt.Errorf("redis publish (rows are in the DB): %w", err)
		}
		return nil
	default:
		a.state.Requeue(q, ix, bars)
		return fmt.Errorf("flush %d quotes, %d indices, %d bars: %w", len(q), len(ix), len(bars), err)
	}
}

// control runs every 5 s: plan symbols, open/close streams by the clock, poll
// what the stream does not cover, and report status and health.
func (a *app) control(ctx context.Context) {
	var (
		poolCancel context.CancelFunc
		poolDone   chan struct{}
		downSince  time.Time
		lastHealth time.Time
		lastCal    = time.Now()
		pollMu     sync.Mutex
		polling    bool
		filled     = map[string]time.Time{} // outside hours: symbol → last REST fill attempt
	)
	stopPool := func() {
		if poolCancel != nil {
			poolCancel()
			<-poolDone
			poolCancel = nil
		}
	}
	defer stopPool()
	// secdefs fetches today's reference/ceiling/floor (secdef REST allows ~1k/h).
	secdefMu := sync.Mutex{}
	secdefBusy := false
	// due is evaluated only when a worker starts: SecDefDue marks symbols as asked.
	secdefs := func(due func() []string) {
		secdefMu.Lock()
		if secdefBusy {
			secdefMu.Unlock()
			return
		}
		syms := due()
		if len(syms) == 0 {
			secdefMu.Unlock()
			return
		}
		secdefBusy = true
		secdefMu.Unlock()
		go func() {
			defer func() { secdefMu.Lock(); secdefBusy = false; secdefMu.Unlock() }()
			if _, err := a.poller.SecDefs(ctx, syms); err != nil && ctx.Err() == nil {
				a.log.Warn("secdef", "symbols", len(syms), "err", err)
			}
		}()
	}
	pollBusy := func() bool { pollMu.Lock(); defer pollMu.Unlock(); return polling }
	pollOnce := func(syms []string, secdef bool) {
		pollMu.Lock()
		if polling || len(syms) == 0 {
			pollMu.Unlock()
			return
		}
		polling = true
		pollMu.Unlock()
		go func() {
			defer func() { pollMu.Lock(); polling = false; pollMu.Unlock() }()
			if _, err := a.poller.Once(ctx, syms, secdef, time.Now()); err != nil && ctx.Err() == nil {
				a.log.Warn("poll", "symbols", len(syms), "err", err)
			}
		}()
	}

	t := time.NewTicker(5 * time.Second)
	defer t.Stop()
	for {
		now := time.Now()
		if now.Sub(lastCal) > time.Hour {
			if err := a.loadCalendar(ctx); err != nil {
				a.log.Warn("calendar", "err", err)
			}
			lastCal = now
		}
		day := realtime.TradingDay(now, a.cal)
		demand, err := a.broker.Demand(ctx, now.Add(-time.Minute), 2000)
		if err != nil && ctx.Err() == nil {
			a.log.Warn("demand", "err", err)
		}
		if now.Sub(lastCal) == 0 { // reloaded the calendar this tick: refresh listings too
			if err := a.loadListed(ctx); err != nil {
				a.log.Warn("symbols", "err", err)
			}
		}
		demand = realtime.ListedOnly(demand, a.listed)
		ws, poll := realtime.Plan(a.base, demand, a.pool.Capacity())
		state := "idle"

		if realtime.InRunWindow(now, day) {
			if poolCancel == nil {
				if last := a.state.LastTS(); !last.IsZero() && last.In(realtime.VN).YearDay() != now.In(realtime.VN).YearDay() {
					a.state.NewDay(now) // yesterday's records from REST are ignored from here on
				}
				poolCancel, poolDone = a.startPool(ctx)
				downSince = now
			}
			a.pool.SetPlan(ws)
			// Today's reference/ceiling/floor, once per symbol per day: streams carry no secdef.
			planned := append(append([]string{}, ws...), poll...)
			secdefs(func() []string { return a.state.SecDefDue(planned, now) })
			if a.pool.Authed() > 0 {
				downSince = time.Time{}
				state = "ws"
				// Authenticated but silent through continuous trading: not a working feed.
				if s := realtime.SessionAt(now, day); (s == realtime.SessionMorning || s == realtime.SessionAfternoon) &&
					now.Sub(a.state.LastTS()) > 3*time.Minute && now.Sub(a.started) > 3*time.Minute {
					state = "down"
				}
			} else if downSince.IsZero() {
				downSince = now
			}
			if !downSince.IsZero() && now.Sub(downSince) > 30*time.Second {
				poll = append(ws, poll...) // stream down: everything falls back to REST
				state = "poll"
			}
			pollOnce(poll, false) // over-cap symbols, or everything while the stream is down
			if now.Sub(lastHealth) >= time.Minute {
				h := "up"
				if state != "ws" {
					h = state // poll | down
				}
				if err := a.writer.Health(ctx, "ws", h, now); err != nil {
					a.log.Warn("health", "err", err)
				}
				lastHealth = now
			}
		} else {
			stopPool()
			// Outside hours: fill newly watched symbols once from REST, keep the rest as is.
			// At most every 30 min per symbol, so a symbol DNSE cannot answer (suspended,
			// newly listed) is not re-polled every tick, and a transient failure is retried.
			if !pollBusy() {
				var missing []string
				for _, s := range demand {
					if !a.state.Has(s) && now.Sub(filled[s]) >= 30*time.Minute {
						filled[s] = now
						missing = append(missing, s)
					}
				}
				pollOnce(missing, true)
			}
		}

		if err := a.broker.SetStatus(ctx, realtime.FeedStatus{
			State: state, Session: realtime.SessionAt(now, day), TS: a.state.LastTS(),
		}); err != nil && ctx.Err() == nil {
			a.log.Warn("status", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
