package alerter

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// PGStore reads rules and market facts and writes deliveries as the hm_alerter role.
type PGStore struct{ pool *pgxpool.Pool }

func NewPGStore(ctx context.Context, url string) (*PGStore, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, fmt.Errorf("alerter: connect: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("alerter: ping: %w", err)
	}
	return &PGStore{pool: pool}, nil
}

var (
	_ Store     = (*PGStore)(nil)
	_ LinkStore = (*PGStore)(nil)
)

func (s *PGStore) Close() { s.pool.Close() }

func (s *PGStore) DueRules(ctx context.Context) ([]RuleCtx, error) {
	rows, err := s.pool.Query(ctx, `
SELECT r.id, r.owner_id, r.kind, r.target, r.value::float8, r.channels, r.once, r.fired, r.fired_at, r.fired_data_date, r.created_at,
       u.email, u.name, COALESCE(p.quiet_from, ''), COALESCE(p.quiet_to, ''), COALESCE(tg.target, '')
FROM app.alert_rules r
JOIN app.users u ON u.id = r.owner_id
LEFT JOIN app.notify_prefs p ON p.owner_id = r.owner_id
LEFT JOIN app.notify_channels tg ON tg.owner_id = r.owner_id AND tg.channel = 'telegram' AND tg.verified
WHERE r.enabled AND (NOT r.fired OR NOT r.once)`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RuleCtx
	for rows.Next() {
		var rc RuleCtx
		if err := rows.Scan(&rc.ID, &rc.OwnerID, &rc.Kind, &rc.Target, &rc.Value, &rc.Channels, &rc.Once, &rc.Fired,
			&rc.FiredAt, &rc.FiredData, &rc.CreatedAt, &rc.Email, &rc.Name, &rc.Prefs.QuietFrom, &rc.Prefs.QuietTo, &rc.TelegramChat); err != nil {
			return nil, err
		}
		out = append(out, rc)
	}
	return out, rows.Err()
}

// eodDueHour: a session's daily data is expected from 18:00 Vietnam time on, as in store.DataLag.
const eodDueHour = 18

// ExpectedSession returns the last trading day whose daily data should be in by now:
// mkt.trading_calendar where it has the date, else Monday–Friday.
func (s *PGStore) ExpectedSession(ctx context.Context, now time.Time) (time.Time, error) {
	local := now.In(vn)
	if local.Hour() < eodDueHour {
		local = local.AddDate(0, 0, -1)
	}
	var d time.Time
	err := s.pool.QueryRow(ctx, `
SELECT max(x.d) FROM (SELECT $1::date - n AS d FROM generate_series(0, 30) n) x
LEFT JOIN mkt.trading_calendar c ON c.d = x.d
WHERE COALESCE(c.is_trading, EXTRACT(ISODOW FROM x.d) < 6)`, local.Format(time.DateOnly)).Scan(&d)
	return d, err
}

// snapTradingDaySQL keeps a quotes_snapshot row q only when its Vietnam date is a trading day:
// a weekend or holiday refresh carries the previous session's numbers (see internal/store).
const snapTradingDaySQL = ` AND COALESCE(
  (SELECT c.is_trading FROM mkt.trading_calendar c WHERE c.d = (q.ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
  EXTRACT(ISODOW FROM q.ts AT TIME ZONE 'Asia/Ho_Chi_Minh') < 6)`

func (s *PGStore) Facts(ctx context.Context, r Rule) (Facts, error) {
	switch r.Kind {
	case "above", "below":
		return s.priceFacts(ctx, r.Target)
	case "vol":
		return s.volFacts(ctx, r.Target)
	case "score":
		var f Facts
		err := s.pool.QueryRow(ctx, `SELECT convergence::float8, d FROM mkt.scores_daily
			WHERE symbol=$1 AND convergence IS NOT NULL ORDER BY d DESC LIMIT 1`, r.Target).Scan(&f.Convergence, &f.DataDate)
		return f, noRows(err)
	case "phase":
		return s.phaseFacts(ctx, r.Target)
	case "verdict":
		if r.Target == Watchlist {
			return s.watchlistFacts(ctx, r.OwnerID)
		}
		return s.verdictFacts(ctx, r.Target)
	case "news":
		return s.newsFacts(ctx, r.Target)
	}
	return Facts{}, nil
}

func noRows(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	return err
}

// lastDaily returns the newest daily close (nghìn đồng) and its date, if any.
func (s *PGStore) lastDaily(ctx context.Context, symbol string) (c float64, d time.Time, ok bool, err error) {
	err = s.pool.QueryRow(ctx, `SELECT c::float8/1000, d FROM mkt.ohlcv_daily WHERE symbol=$1 ORDER BY d DESC LIMIT 1`, symbol).Scan(&c, &d)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, d, false, nil
	}
	return c, d, err == nil, err
}

func (s *PGStore) priceFacts(ctx context.Context, symbol string) (Facts, error) {
	var f Facts
	close, day, hasDaily, err := s.lastDaily(ctx, symbol)
	if err != nil {
		return f, err
	}
	var last float64
	var ts time.Time
	err = s.pool.QueryRow(ctx, `SELECT q.last::float8/1000, q.ts FROM mkt.quotes_snapshot q WHERE q.symbol=$1`+snapTradingDaySQL, symbol).Scan(&last, &ts)
	hasSnap := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return f, err
	}
	// ts is compared by its Vietnam calendar date against the bar's DATE.
	y, m, d := ts.In(vn).Date()
	snapDay := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	switch {
	case hasSnap && (!hasDaily || snapDay.After(day)):
		f.Price, f.DataDate = &last, snapDay
	case hasDaily:
		f.Price, f.DataDate = &close, day
	}
	return f, nil
}

func (s *PGStore) volFacts(ctx context.Context, symbol string) (Facts, error) {
	var f Facts
	var ratio *float64
	err := s.pool.QueryRow(ctx, `
SELECT q.total_v::float8 / NULLIF(a.avg_v, 0), (q.ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
FROM mkt.quotes_snapshot q,
     LATERAL (SELECT avg(v)::float8 AS avg_v FROM (
         SELECT v FROM mkt.ohlcv_daily WHERE symbol=$1 ORDER BY d DESC LIMIT 20) x) a
WHERE q.symbol=$1 AND (q.ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`+snapTradingDaySQL, symbol).Scan(&ratio, &f.DataDate)
	if err := noRows(err); err != nil {
		return f, err
	}
	if ratio == nil {
		err = s.pool.QueryRow(ctx, `SELECT vol_x::float8, d FROM mkt.scores_daily
			WHERE symbol=$1 AND vol_x IS NOT NULL ORDER BY d DESC LIMIT 1`, symbol).Scan(&ratio, &f.DataDate)
		if err := noRows(err); err != nil {
			return f, err
		}
	}
	f.VolRatio = ratio
	return f, nil
}

func (s *PGStore) phaseFacts(ctx context.Context, slug string) (Facts, error) {
	var f Facts
	rows, err := s.pool.Query(ctx, `SELECT w.phase, w.d FROM mkt.sector_waves w
		JOIN mkt.sectors s ON s.code = w.sector_code WHERE s.slug=$1 ORDER BY w.d DESC LIMIT 2`, slug)
	if err != nil {
		return f, err
	}
	defer rows.Close()
	var phases []string
	for rows.Next() {
		var p string
		var d time.Time
		if err := rows.Scan(&p, &d); err != nil {
			return f, err
		}
		if len(phases) == 0 {
			f.PhaseDate = d
		}
		phases = append(phases, p)
	}
	if len(phases) > 0 {
		f.Phase = phases[0]
	}
	if len(phases) > 1 {
		f.PrevPhase = phases[1]
	}
	return f, rows.Err()
}

// verdictFacts reads the newest two conclusions of a symbol. They come from scores_daily and not
// from mkt.signals, whose rows a pipeline re-run deletes and writes again.
func (s *PGStore) verdictFacts(ctx context.Context, symbol string) (Facts, error) {
	var f Facts
	err := s.pool.QueryRow(ctx, `
SELECT a.verdict, a.convergence::float8, a.d, COALESCE(a.prev, '')
FROM (SELECT d, verdict, convergence, lead(verdict) OVER (ORDER BY d DESC) AS prev
      FROM (SELECT d, verdict, convergence FROM mkt.scores_daily
            WHERE symbol=$1 AND verdict IS NOT NULL ORDER BY d DESC LIMIT 2) x) a
ORDER BY a.d DESC LIMIT 1`, symbol).Scan(&f.Verdict, &f.Convergence, &f.DataDate, &f.PrevVerdict)
	return f, noRows(err)
}

// watchlistFacts returns the newest session scored for any symbol the owner follows, and the
// symbols whose conclusion changed on it. A symbol last scored earlier has no change that day.
func (s *PGStore) watchlistFacts(ctx context.Context, owner string) (Facts, error) {
	var f Facts
	rows, err := s.pool.Query(ctx, `
SELECT w.symbol, x.ds[1], x.vs[1], COALESCE(x.vs[2], '')
FROM app.watchlist_items w
CROSS JOIN LATERAL (
  SELECT array_agg(d ORDER BY d DESC) AS ds, array_agg(verdict ORDER BY d DESC) AS vs
  FROM (SELECT d, verdict FROM mkt.scores_daily
        WHERE symbol = w.symbol AND verdict IS NOT NULL ORDER BY d DESC LIMIT 2) y
) x
WHERE w.owner_id = $1 AND x.ds IS NOT NULL
ORDER BY x.ds[1] DESC, w.symbol`, owner)
	if err != nil {
		return f, err
	}
	defer rows.Close()
	for rows.Next() {
		var c VerdictChange
		var d time.Time
		if err := rows.Scan(&c.Symbol, &d, &c.To, &c.From); err != nil {
			return f, err
		}
		if f.DataDate.IsZero() {
			f.DataDate = d
		}
		if d.Equal(f.DataDate) && c.From != "" && c.From != c.To {
			f.Changes = append(f.Changes, c)
		}
	}
	return f, rows.Err()
}

func (s *PGStore) newsFacts(ctx context.Context, symbol string) (Facts, error) {
	var f Facts
	rows, err := s.pool.Query(ctx, `SELECT n.title, n.published_at, COALESCE(n.impact, 0)
		FROM mkt.news n JOIN mkt.news_symbols ns ON ns.news_id = n.id
		WHERE ns.symbol=$1 AND n.published_at > now() - interval '7 days'
		ORDER BY n.published_at DESC`, symbol)
	if err != nil {
		return f, err
	}
	defer rows.Close()
	for rows.Next() {
		var n NewsItem
		if err := rows.Scan(&n.Title, &n.PublishedAt, &n.Impact); err != nil {
			return f, err
		}
		f.News = append(f.News, n)
	}
	return f, rows.Err()
}

func (s *PGStore) InsertDelivery(ctx context.Context, d Delivery) (int64, error) {
	var id int64
	err := s.pool.QueryRow(ctx, `INSERT INTO app.alert_deliveries (rule_id, owner_id, channel, status, title, body, error)
		VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, '')) RETURNING id`,
		d.RuleID, d.OwnerID, d.Channel, d.Status, d.Title, d.Body, d.Error).Scan(&id)
	return id, err
}

// MarkFired records the fire time and the session behind it; only once-rules are flagged fired (repeating rules re-arm daily).
func (s *PGStore) MarkFired(ctx context.Context, ruleID string, at, dataDate time.Time) error {
	var day *time.Time
	if !dataDate.IsZero() {
		day = &dataDate
	}
	_, err := s.pool.Exec(ctx, `UPDATE app.alert_rules SET fired = once, fired_at = $2, fired_data_date = $3, updated_at = now() WHERE id = $1`, ruleID, at, day)
	return err
}

// QueuedDeliveries returns email and Telegram deliveries held by quiet hours, with the
// owner's current Telegram chat ("" if unlinked meanwhile).
func (s *PGStore) QueuedDeliveries(ctx context.Context) ([]Queued, error) {
	rows, err := s.pool.Query(ctx, `
SELECT d.id, COALESCE(d.rule_id, ''), d.owner_id, d.channel, d.status, d.title, d.body, COALESCE(d.error, ''),
       u.email, COALESCE(tg.target, ''), COALESCE(p.quiet_from, ''), COALESCE(p.quiet_to, '')
FROM app.alert_deliveries d
JOIN app.users u ON u.id = d.owner_id
LEFT JOIN app.notify_prefs p ON p.owner_id = d.owner_id
LEFT JOIN app.notify_channels tg ON tg.owner_id = d.owner_id AND tg.channel = 'telegram' AND tg.verified
WHERE d.status = 'queued' AND d.channel IN ('email', 'telegram') ORDER BY d.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Queued
	for rows.Next() {
		var q Queued
		if err := rows.Scan(&q.ID, &q.RuleID, &q.OwnerID, &q.Channel, &q.Status, &q.Title, &q.Body, &q.Error,
			&q.Email, &q.TelegramChat, &q.Prefs.QuietFrom, &q.Prefs.QuietTo); err != nil {
			return nil, err
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

func (s *PGStore) SetStatus(ctx context.Context, id int64, status, errText string) error {
	_, err := s.pool.Exec(ctx, `UPDATE app.alert_deliveries SET status=$2, error=NULLIF($3, '') WHERE id=$1`, id, status, errText)
	return err
}

// LinkTelegram binds chatID to the account whose pending one-time code (≤ 30 minutes old,
// written by the web app) matches, and clears the code; false when nothing matches.
func (s *PGStore) LinkTelegram(ctx context.Context, code, chatID string) (bool, error) {
	tag, err := s.pool.Exec(ctx, `UPDATE app.notify_channels SET target = $2, secret = NULL, verified = TRUE
		WHERE channel = 'telegram' AND secret = $1 AND NOT verified AND created_at > now() - interval '30 minutes'`, code, chatID)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// UnlinkTelegram removes every account link to chatID (the user sent /stop).
func (s *PGStore) UnlinkTelegram(ctx context.Context, chatID string) (int64, error) {
	tag, err := s.pool.Exec(ctx, `DELETE FROM app.notify_channels WHERE channel = 'telegram' AND verified AND target = $1`, chatID)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}
