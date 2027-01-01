package store

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// MarketStore reads the market-wide tables behind the market pages
// (workstream D, docs/13-mvp-plan.md §4). Rows come back in display units:
// index values in points (ohlcv_daily stores them ×100), money in đồng.
// A nil pointer or an empty slice means "no data yet", never an error.
// StaleChecker reports whether the daily data is behind the trading calendar.
type StaleChecker interface {
	// DataLag returns the last VNINDEX daily bar date and the last session whose EOD load
	// should be in by `now` (zero when the calendar has no row yet).
	DataLag(ctx context.Context, now time.Time) (lastBar, expected time.Time, err error)
}

// eodDueHour: a session's daily bars are expected from 18:00 Asia/Ho_Chi_Minh on (the
// after-close EOD load starts at 16:40 and takes under an hour).
const eodDueHour = 18

func (p *Postgres) DataLag(ctx context.Context, now time.Time) (lastBar, expected time.Time, err error) {
	local := now.In(time.FixedZone("ICT", 7*3600))
	cutoff := local
	if local.Hour() < eodDueHour {
		cutoff = local.AddDate(0, 0, -1)
	}
	var bar, exp *time.Time
	err = p.pool.QueryRow(ctx, `
		SELECT (SELECT max(d) FROM mkt.ohlcv_daily WHERE symbol = 'VNINDEX'),
		       (SELECT max(d) FROM mkt.trading_calendar WHERE is_trading AND d <= $1::date)`,
		cutoff.Format("2006-01-02")).Scan(&bar, &exp)
	if bar != nil {
		lastBar = *bar
	}
	if exp != nil {
		expected = *exp
	}
	return lastBar, expected, err
}

type MarketStore interface {
	// IndexQuotes returns one row per mkt.indices code with at least one bar.
	// realtime=true lets a newer mkt.index_snapshot row replace the last close.
	IndexQuotes(ctx context.Context, realtime bool) ([]IndexQuoteRow, error)
	// IndexSeries returns the last n daily closes of an index, oldest first.
	IndexSeries(ctx context.Context, code string, n int) ([]SeriesPoint, error)
	// RegimeHistory returns the last n regime rows, oldest first.
	RegimeHistory(ctx context.Context, n int) ([]RegimeRow, error)
	Breadth(ctx context.Context) (*BreadthRow, error)
	Brief(ctx context.Context) (*BriefRow, error)
	// SectorWaves returns sectors of one ICB level with up to weeks+1 weekly
	// points (the last row of each ISO week), oldest first.
	SectorWaves(ctx context.Context, level, weeks int) ([]SectorWaveRow, error)
	// Universe returns every listed symbol that has a bar and a scored
	// (verdict + stage) analytics row.
	Universe(ctx context.Context) ([]UniverseRow, error)
	// Changes returns what the newest scored session changed; nil before the first one.
	Changes(ctx context.Context) (*ChangesRow, error)
	ListedCount(ctx context.Context) (int, error)
	// News lists items published at or before q.Before, newest first, with the total.
	News(ctx context.Context, q NewsQuery) ([]NewsRow, int, error)
	// NewsArticle finds an item by slug (or numeric id) published at or before `before`.
	NewsArticle(ctx context.Context, slug string, before time.Time) (NewsRow, error)
	// Macro returns every series in macro_meta order with its last n points, oldest first.
	Macro(ctx context.Context, n int) ([]MacroSeriesRow, error)
}

type IndexQuoteRow struct {
	Code, Name        string
	Value             float64 // points
	Change, ChangePct float64 // points, %
	Traded            int64   // đồng
	AsOf              time.Time
	Realtime          bool
	Spark             []float64 // last closes, oldest first
}

type SeriesPoint struct {
	D time.Time
	V float64
}

type RegimeRow struct {
	D                time.Time
	State            string
	ExposurePct      int
	DistributionDays int
	Breadth          *float64
	Rationale        []byte // JSONB: [{k,v,text}] or ["text"]
	// Set on the newest row only: first day and length of the current run of
	// this state, looked up over the whole table (it may start before the window).
	RunSince    time.Time
	RunSessions int
}

type BreadthRow struct {
	D                           time.Time
	Adv, Dec, Unch, Ceil, Floor int
	AboveMA50                   float64
	NewHigh, NewLow             int
}

type BriefRow struct {
	D     time.Time
	Lines []string
}

type WavePoint struct {
	D           time.Time
	RS, Mom     float64
	Phase       string
	Score       *int
	Delta       *int
	Share       *float64
	Index       *float64
	IndexChange *float64
	ForeignNet  *int64 // đồng
	PropNet     *int64 // đồng
}

type SectorWaveRow struct {
	Code, Slug, Name, Short string
	Level                   int
	Points                  []WavePoint // oldest → newest
}

type SectorRef struct{ Code, Slug, Name string }

type UniverseRow struct {
	Symbol, Name, Exchange string
	VN30                   bool
	Sector                 SectorRef // display sector (level 2); zero when unmapped
	ICB                    [3]string // ICB codes at levels 1..3
	D                      time.Time
	PrevD                  time.Time // date of the bar before D; zero when the symbol has one bar
	Close, PrevClose       int64     // đồng
	Volume                 int64
	Scores                 [6]int
	MissingScores          []int // indexes into Scores whose analyst had no data (NULL); their 0 is a placeholder
	Convergence, Early     int
	Verdict, Stage         string // canonical keys
	RSRatio, RSMom         *float64
	VolX, PivotDist        *float64
	Pivot                  *int64 // đồng
}

// ChangesRow lists the symbols whose conclusion differs from their previous scored session, or
// that closed above the pivot for the first time, on session D.
type ChangesRow struct {
	D    time.Time
	Rows []ChangeRow
}

type ChangeRow struct {
	Symbol, Verdict string
	From            string // previous verdict; "" when it did not change or there is none
	Breakout        *bool  // nil = no breakout; else whether volume confirmed it
}

type NewsQuery struct {
	Symbol    string
	Sentiment string // pos | neu | neg | ""
	Impact    int    // 1..3, 0 = any
	Before    time.Time
	Limit     int
	Offset    int
}

type NewsRow struct {
	ID                                          int64
	Slug, Source, URL, Title, Summary, Category string
	PublishedAt                                 time.Time
	Sentiment                                   *float64
	Impact                                      *int
	Symbols                                     []string
}

type MacroSeriesRow struct {
	Code, Name, Unit, Freq, Source string
	Points                         []SeriesPoint
}

// Sentiment buckets (A2 in the task findings): REAL in [-1,1].
const sentimentCut = 0.2

func (p *Postgres) IndexQuotes(ctx context.Context, realtime bool) ([]IndexQuoteRow, error) {
	const sparkN = 40
	rows, err := p.pool.Query(ctx, `
		SELECT i.code, i.name, b.cs, b.ds, b.vals,
		       s.ts, s.value, s.change, s.pct, s.total_val, dm.ts, dm.c
		FROM mkt.indices i
		JOIN LATERAL (
			SELECT array_agg(c ORDER BY d) AS cs, array_agg(d ORDER BY d) AS ds,
			       array_agg(COALESCE(value, 0) ORDER BY d) AS vals
			FROM (SELECT d, c, value FROM mkt.ohlcv_daily o WHERE o.symbol = i.code ORDER BY d DESC LIMIT $1) x
		) b ON b.cs IS NOT NULL
		LEFT JOIN mkt.index_snapshot s ON s.code = i.code
		LEFT JOIN LATERAL (
			SELECT m.ts, m.c FROM mkt.ohlcv_1m m
			WHERE m.symbol = i.code
			  AND m.ts >= ((b.ds[array_upper(b.ds, 1)] + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
			  AND m.ts <= now() - $2::interval
			ORDER BY m.ts DESC LIMIT 1
		) dm ON NOT $3
		ORDER BY i.sort, i.code`, sparkN, delayedLag, realtime)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []IndexQuoteRow
	for rows.Next() {
		var (
			r      IndexQuoteRow
			cs     []int64
			ds     []time.Time
			vals   []int64
			snapTS *time.Time
			sv, sc *float64
			sp     *float32
			stv    *int64
			dts    *time.Time
			dc     *int64
		)
		if err := rows.Scan(&r.Code, &r.Name, &cs, &ds, &vals, &snapTS, &sv, &sc, &sp, &stv, &dts, &dc); err != nil {
			return nil, err
		}
		n := len(cs)
		r.Spark = make([]float64, n)
		for i, c := range cs {
			r.Spark[i] = float64(c) / 100
		}
		r.Value, r.AsOf, r.Traded = r.Spark[n-1], ds[n-1], vals[n-1]
		if n > 1 {
			prev := r.Spark[n-2]
			r.Change = round2(r.Value - prev)
			r.ChangePct = round2((r.Value/prev - 1) * 100)
		}
		// A snapshot from a later trading day than the last close is the live value.
		if realtime && snapTS != nil && sv != nil && snapTS.UTC().Truncate(24*time.Hour).After(r.AsOf) {
			r.Value, r.Change, r.AsOf, r.Realtime = *sv, round2(*sc), snapTS.UTC(), true
			r.ChangePct = round2(float64(*sp))
			if stv != nil {
				r.Traded = *stv
			}
			if r.Spark = append(r.Spark, *sv); len(r.Spark) > sparkN {
				r.Spark = r.Spark[len(r.Spark)-sparkN:]
			}
		} else if !realtime && dts != nil && dc != nil && *dc > 0 {
			// Free: today's index as of the last minute bar that closed 15 minutes ago.
			// Traded value is left out (0 → "—"): the running total is realtime data.
			prev := r.Value
			r.Value, r.AsOf, r.Realtime, r.Traded = float64(*dc)/100, dts.UTC().Add(time.Minute), true, 0
			r.Change, r.ChangePct = round2(r.Value-prev), round2((r.Value/prev-1)*100)
			if r.Spark = append(r.Spark, r.Value); len(r.Spark) > sparkN {
				r.Spark = r.Spark[len(r.Spark)-sparkN:]
			}
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (p *Postgres) IndexSeries(ctx context.Context, code string, n int) ([]SeriesPoint, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT d, c FROM (SELECT d, c FROM mkt.ohlcv_daily WHERE symbol = $1 ORDER BY d DESC LIMIT $2) x ORDER BY d`, code, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SeriesPoint
	for rows.Next() {
		var (
			d time.Time
			c int64
		)
		if err := rows.Scan(&d, &c); err != nil {
			return nil, err
		}
		out = append(out, SeriesPoint{D: d, V: float64(c) / 100})
	}
	return out, rows.Err()
}

func (p *Postgres) RegimeHistory(ctx context.Context, n int) ([]RegimeRow, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT d, state, exposure_pct, distribution_days, breadth, rationale FROM (
			SELECT * FROM mkt.market_regime ORDER BY d DESC LIMIT $1) x ORDER BY d`, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RegimeRow
	for rows.Next() {
		var (
			r  RegimeRow
			br *float32
		)
		if err := rows.Scan(&r.D, &r.State, &r.ExposurePct, &r.DistributionDays, &br, &r.Rationale); err != nil {
			return nil, err
		}
		if br != nil {
			v := float64(*br)
			r.Breadth = &v
		}
		out = append(out, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}
	last := &out[len(out)-1]
	err = p.pool.QueryRow(ctx, `
		SELECT min(d), count(*) FROM mkt.market_regime
		WHERE d > COALESCE((SELECT max(d) FROM mkt.market_regime WHERE state <> $1), '-infinity'::date)`, last.State).
		Scan(&last.RunSince, &last.RunSessions)
	return out, err
}

func (p *Postgres) Breadth(ctx context.Context) (*BreadthRow, error) {
	var (
		b    BreadthRow
		ma50 float32
	)
	err := p.pool.QueryRow(ctx, `
		SELECT d, adv, dec, unch, ceil, floor, above_ma50, new_high, new_low
		FROM mkt.market_breadth WHERE exchange = 'ALL' ORDER BY d DESC LIMIT 1`).
		Scan(&b.D, &b.Adv, &b.Dec, &b.Unch, &b.Ceil, &b.Floor, &ma50, &b.NewHigh, &b.NewLow)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	b.AboveMA50 = round2(float64(ma50))
	return &b, nil
}

func (p *Postgres) Brief(ctx context.Context) (*BriefRow, error) {
	var (
		b   BriefRow
		raw []byte
	)
	err := p.pool.QueryRow(ctx, `SELECT d, lines FROM mkt.market_brief ORDER BY d DESC LIMIT 1`).Scan(&b.D, &raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(raw, &b.Lines); err != nil {
		return nil, err
	}
	return &b, nil
}

func (p *Postgres) SectorWaves(ctx context.Context, level, weeks int) ([]SectorWaveRow, error) {
	rows, err := p.pool.Query(ctx, `
		WITH weekly AS (
			SELECT DISTINCT ON (w.sector_code, date_trunc('week', w.d)) w.*
			FROM mkt.sector_waves w
			JOIN mkt.sectors s ON s.code = w.sector_code AND s.level = $1
			ORDER BY w.sector_code, date_trunc('week', w.d), w.d DESC
		), ranked AS (
			SELECT weekly.*, row_number() OVER (PARTITION BY sector_code ORDER BY d DESC) AS rn FROM weekly
		)
		SELECT s.code, COALESCE(s.slug, s.code), s.name_vi, COALESCE(s.short, s.name_vi), s.level,
		       r.d, r.rs_ratio, r.rs_momentum, r.phase, r.score, r.delta, r.share, r.index_value,
		       r.index_change, r.foreign_net, r.prop_net
		FROM ranked r JOIN mkt.sectors s ON s.code = r.sector_code
		WHERE r.rn <= $2
		ORDER BY s.code, r.d`, level, weeks+1)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SectorWaveRow
	for rows.Next() {
		var (
			s          SectorWaveRow
			pt         WavePoint
			rs, mom    float32
			score, del *int16
			share, ich *float32
		)
		if err := rows.Scan(&s.Code, &s.Slug, &s.Name, &s.Short, &s.Level, &pt.D, &rs, &mom, &pt.Phase,
			&score, &del, &share, &pt.Index, &ich, &pt.ForeignNet, &pt.PropNet); err != nil {
			return nil, err
		}
		pt.RS, pt.Mom = round2(float64(rs)), round2(float64(mom))
		pt.Score, pt.Delta = intp(score), intp(del)
		pt.Share, pt.IndexChange = floatp(share), floatp(ich)
		if n := len(out); n > 0 && out[n-1].Code == s.Code {
			out[n-1].Points = append(out[n-1].Points, pt)
			continue
		}
		s.Points = []WavePoint{pt}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (p *Postgres) Universe(ctx context.Context) ([]UniverseRow, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT s.symbol, s.name, s.exchange, s.is_vn30,
		       COALESCE(sec.code, ''), COALESCE(sec.slug, sec.code, ''), COALESCE(sec.name_vi, ''),
		       COALESCE(s.icb_l1, ''), COALESCE(s.icb_l2, ''), COALESCE(s.icb_l3, ''),
		       b.ds[1], b.ds[2], b.cs[1], COALESCE(b.cs[2], 0), b.vs[1],
		       sc.tech, sc.fund, sc.flow, sc.macro, sc.news, sc.risk,
		       COALESCE(sc.convergence, 0), COALESCE(sc.early_score, 0),
		       sc.verdict, sc.stage, sc.rs_ratio, sc.rs_momentum, sc.vol_x, sc.pivot_dist, ind.pivot
		FROM mkt.symbols s
		JOIN LATERAL (
			SELECT array_agg(d ORDER BY d DESC) AS ds, array_agg(c ORDER BY d DESC) AS cs, array_agg(v ORDER BY d DESC) AS vs
			FROM (SELECT d, c, v FROM mkt.ohlcv_daily o WHERE o.symbol = s.symbol ORDER BY d DESC LIMIT 2) x
		) b ON b.ds IS NOT NULL
		JOIN LATERAL (
			SELECT * FROM mkt.scores_daily x
			WHERE x.symbol = s.symbol AND x.verdict IS NOT NULL AND x.stage IS NOT NULL
			ORDER BY x.d DESC LIMIT 1
		) sc ON TRUE
		LEFT JOIN LATERAL (
			SELECT pivot FROM mkt.indicators_daily i WHERE i.symbol = s.symbol ORDER BY i.d DESC LIMIT 1
		) ind ON TRUE
		LEFT JOIN mkt.sectors sec ON sec.code = s.sector_code
		WHERE s.status = 'listed'
		ORDER BY s.symbol`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []UniverseRow
	for rows.Next() {
		var (
			r                      UniverseRow
			sc                     [6]*int16
			conv, early            int16
			rs, mom, volx, pivDist *float32
			prevD                  *time.Time
		)
		if err := rows.Scan(&r.Symbol, &r.Name, &r.Exchange, &r.VN30,
			&r.Sector.Code, &r.Sector.Slug, &r.Sector.Name, &r.ICB[0], &r.ICB[1], &r.ICB[2],
			&r.D, &prevD, &r.Close, &r.PrevClose, &r.Volume,
			&sc[0], &sc[1], &sc[2], &sc[3], &sc[4], &sc[5], &conv, &early,
			&r.Verdict, &r.Stage, &rs, &mom, &volx, &pivDist, &r.Pivot); err != nil {
			return nil, err
		}
		scores, missing := scoreList(sc)
		copy(r.Scores[:], scores)
		r.MissingScores = missing
		r.Convergence, r.Early = int(conv), int(early)
		if prevD != nil {
			r.PrevD = *prevD
		}
		r.RSRatio, r.RSMom, r.VolX, r.PivotDist = floatp(rs), floatp(mom), floatp(volx), floatp(pivDist)
		out = append(out, r)
	}
	return out, rows.Err()
}

// Changes compares verdicts in scores_daily, as the alerter does, and takes the breakout from
// mkt.signals. A symbol not scored on the newest session has no change that day.
func (p *Postgres) Changes(ctx context.Context) (*ChangesRow, error) {
	var d *time.Time
	if err := p.pool.QueryRow(ctx, `SELECT max(d) FROM mkt.scores_daily WHERE verdict IS NOT NULL`).Scan(&d); err != nil || d == nil {
		return nil, err
	}
	rows, err := p.pool.Query(ctx, `
		SELECT a.symbol, a.verdict, CASE WHEN p.verdict <> a.verdict THEN p.verdict ELSE '' END, g.confirmed
		FROM mkt.scores_daily a
		JOIN mkt.symbols s ON s.symbol = a.symbol AND s.status = 'listed'
		LEFT JOIN LATERAL (
			SELECT x.verdict FROM mkt.scores_daily x
			WHERE x.symbol = a.symbol AND x.d < a.d AND x.verdict IS NOT NULL
			ORDER BY x.d DESC LIMIT 1
		) p ON TRUE
		LEFT JOIN LATERAL (
			SELECT COALESCE((x.payload->>'confirmed')::boolean, FALSE) AS confirmed FROM mkt.signals x
			WHERE x.symbol = a.symbol AND x.type = 'breakout' AND x.payload->>'d' = $1::date::text
			  AND x.ts >= $1::date
			ORDER BY x.ts DESC LIMIT 1
		) g ON TRUE
		WHERE a.d = $1::date AND a.verdict IS NOT NULL
		  AND (p.verdict <> a.verdict OR g.confirmed IS NOT NULL)
		ORDER BY a.symbol`, *d)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := &ChangesRow{D: *d}
	for rows.Next() {
		var r ChangeRow
		if err := rows.Scan(&r.Symbol, &r.Verdict, &r.From, &r.Breakout); err != nil {
			return nil, err
		}
		out.Rows = append(out.Rows, r)
	}
	return out, rows.Err()
}

func (p *Postgres) ListedCount(ctx context.Context) (int, error) {
	var n int
	err := p.pool.QueryRow(ctx, `SELECT count(*) FROM mkt.symbols WHERE status = 'listed'`).Scan(&n)
	return n, err
}

const newsCols = `n.id, COALESCE(n.slug, n.id::text), n.source, n.url, n.title, COALESCE(n.body_text, ''),
	COALESCE(n.category, ''), n.published_at, n.sentiment, n.impact,
	COALESCE((SELECT array_agg(ns.symbol ORDER BY ns.relevance DESC NULLS LAST, ns.symbol)
	          FROM mkt.news_symbols ns WHERE ns.news_id = n.id), '{}')`

func scanNews(row pgx.Row) (NewsRow, error) {
	var (
		n    NewsRow
		sent *float32
		imp  *int16
	)
	err := row.Scan(&n.ID, &n.Slug, &n.Source, &n.URL, &n.Title, &n.Summary, &n.Category, &n.PublishedAt, &sent, &imp, &n.Symbols)
	n.Sentiment, n.Impact = floatp(sent), intp(imp)
	return n, err
}

func (p *Postgres) News(ctx context.Context, q NewsQuery) ([]NewsRow, int, error) {
	where := `n.published_at <= $1
		AND ($2 = '' OR EXISTS (SELECT 1 FROM mkt.news_symbols s WHERE s.news_id = n.id AND s.symbol = $2))
		AND ($3 = '' OR ($3 = 'pos' AND n.sentiment > $4) OR ($3 = 'neg' AND n.sentiment < -$4)
		     OR ($3 = 'neu' AND (n.sentiment IS NULL OR n.sentiment BETWEEN -$4 AND $4)))
		AND ($5 = 0 OR n.impact = $5)`
	args := []any{q.Before, q.Symbol, q.Sentiment, sentimentCut, q.Impact}
	var total int
	if err := p.pool.QueryRow(ctx, `SELECT count(*) FROM mkt.news n WHERE `+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := p.pool.Query(ctx, `SELECT `+newsCols+` FROM mkt.news n WHERE `+where+`
		ORDER BY n.published_at DESC, n.id DESC LIMIT $6 OFFSET $7`, append(args, q.Limit, q.Offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []NewsRow{}
	for rows.Next() {
		n, err := scanNews(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, n)
	}
	return out, total, rows.Err()
}

func (p *Postgres) NewsArticle(ctx context.Context, slug string, before time.Time) (NewsRow, error) {
	id, _ := strconv.ParseInt(slug, 10, 64) // numeric fallback for rows without a slug
	n, err := scanNews(p.pool.QueryRow(ctx, `SELECT `+newsCols+` FROM mkt.news n
		WHERE (n.slug = $1 OR (n.slug IS NULL AND n.id = $2)) AND n.published_at <= $3`, slug, id, before))
	if errors.Is(err, pgx.ErrNoRows) {
		return NewsRow{}, ErrNotFound
	}
	return n, err
}

func (p *Postgres) Macro(ctx context.Context, n int) ([]MacroSeriesRow, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT m.series_code, m.name, m.unit, m.freq, m.source, x.d, x.value::float8
		FROM mkt.macro_meta m
		JOIN LATERAL (
			SELECT d, value FROM (SELECT d, value FROM mkt.macro_series s WHERE s.series_code = m.series_code
			                      ORDER BY d DESC LIMIT $1) y
		) x ON TRUE
		ORDER BY m.sort, m.series_code, x.d`, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MacroSeriesRow
	for rows.Next() {
		var (
			m  MacroSeriesRow
			pt SeriesPoint
		)
		if err := rows.Scan(&m.Code, &m.Name, &m.Unit, &m.Freq, &m.Source, &pt.D, &pt.V); err != nil {
			return nil, err
		}
		if k := len(out); k > 0 && out[k-1].Code == m.Code {
			out[k-1].Points = append(out[k-1].Points, pt)
			continue
		}
		m.Points = []SeriesPoint{pt}
		out = append(out, m)
	}
	return out, rows.Err()
}

func intp(v *int16) *int {
	if v == nil {
		return nil
	}
	i := int(*v)
	return &i
}

func floatp(v *float32) *float64 {
	if v == nil {
		return nil
	}
	f := round2(float64(*v))
	return &f
}
