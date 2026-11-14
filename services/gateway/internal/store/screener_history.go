package store

import (
	"context"
	"sort"
	"time"

	"github.com/horsemoon/gateway/internal/analysis"
	"github.com/horsemoon/gateway/internal/domain"
)

// maxHistoryWeeks bounds the backtest window (about a year of weekly rebalances).
const maxHistoryWeeks = 60

// historySQL returns, for the last maxHistoryWeeks ISO weeks scored by the
// latest model version, every scored row on the week's last scored session, as
// known on that day: the pivot and sector wave as of d, and the newest ratios
// that were already published before d (published_at, else quarter end + 45
// days, + 90 for Q4). Delisted symbols stay; rows flagged illiquid are dropped.
const historySQL = `
WITH mv AS (SELECT model_version FROM mkt.scores_daily WHERE verdict IS NOT NULL AND stage IS NOT NULL ORDER BY d DESC LIMIT 1),
wk AS (SELECT max(s.d) AS d FROM mkt.scores_daily s, mv
       WHERE s.verdict IS NOT NULL AND s.stage IS NOT NULL AND s.model_version = mv.model_version
       GROUP BY date_trunc('week', s.d) ORDER BY 1 DESC LIMIT $1)
SELECT wk.d, sc.symbol, COALESCE(sw.phase, ''),
       COALESCE(sc.convergence,0), COALESCE(sc.early_score,0), sc.verdict, sc.stage,
       COALESCE(sc.rs_ratio,0)::float8, COALESCE(sc.rs_momentum,0)::float8, COALESCE(sc.vol_x,0)::float8, sc.pivot_dist::float8,
       ind.pivot, rq.pe, rq.pb, rq.roe, rq.eps_yoy, sw.foreign_net
FROM wk
JOIN mv ON true
JOIN mkt.scores_daily sc ON sc.d = wk.d AND sc.verdict IS NOT NULL AND sc.stage IS NOT NULL
     AND sc.model_version = mv.model_version AND NOT ('illiquid' = ANY(sc.flags))
JOIN mkt.symbols y ON y.symbol = sc.symbol
LEFT JOIN LATERAL (SELECT pivot FROM mkt.indicators_daily i WHERE i.symbol = sc.symbol AND i.d <= wk.d ORDER BY i.d DESC LIMIT 1) ind ON true
LEFT JOIN LATERAL (SELECT phase, foreign_net FROM mkt.sector_waves w WHERE w.sector_code = y.sector_code AND w.d <= wk.d ORDER BY w.d DESC LIMIT 1) sw ON true
LEFT JOIN LATERAL (
    SELECT pe::float8, pb::float8, (roe * 100)::float8 AS roe, (eps_yoy * 100)::float8 AS eps_yoy
    FROM mkt.ratios_quarterly r
    WHERE r.symbol = sc.symbol AND r.period ~ '^[0-9]{4}Q[1-4]$'
      AND COALESCE(r.published_at,
            (make_date(substr(r.period, 1, 4)::int, substr(r.period, 6, 1)::int * 3, 1) + interval '1 month' - interval '1 day')::date
            + CASE WHEN substr(r.period, 6, 1) = '4' THEN 90 ELSE 45 END) < wk.d
    ORDER BY r.period DESC LIMIT 1) rq ON true
ORDER BY wk.d, sc.symbol`

func (p *Postgres) ScreenerHistory(ctx context.Context) (analysis.History, domain.Meta, error) {
	h := analysis.History{Weeks: []analysis.Week{}, Close: map[string][]*float64{}, Bench: []float64{}, Sessions: []string{}}
	meta := domain.Meta{Freshness: domain.FreshClosed, Source: "db", Missing: []string{}}
	rows, err := p.pool.Query(ctx, historySQL, maxHistoryWeeks)
	if err != nil {
		return h, meta, err
	}
	defer rows.Close()
	var days []time.Time // week d, oldest first
	seen := map[string]bool{}
	for rows.Next() {
		var (
			r                 analysis.Row
			d                 time.Time
			verdict, stage    string
			pivot, foreignNet *int64
		)
		if err := rows.Scan(&d, &r.Symbol, &r.Phase, &r.Convergence, &r.Early, &verdict, &stage,
			&r.RS[0], &r.RS[1], &r.VolX, &r.PivotDist, &pivot, &r.PE, &r.PB, &r.ROE, &r.EPSG, &foreignNet); err != nil {
			return h, meta, err
		}
		if r.Verdict, r.Stage, err = verdictStage(r.Symbol, verdict, stage); err != nil {
			return h, meta, err
		}
		r.RS = [2]float64{round2(r.RS[0]), round2(r.RS[1])}
		r.VolX = round2(r.VolX)
		if r.PivotDist != nil {
			r.PivotDist = ptrF(round2(*r.PivotDist))
		}
		if pivot != nil {
			r.Pivot = ptrF(float64(*pivot) / 1000)
		}
		if foreignNet != nil {
			r.SectorForeignNet = ptrF(round1(float64(*foreignNet) / 1e9))
		}
		if n := len(days); n == 0 || !days[n-1].Equal(d) {
			days = append(days, d)
			h.Weeks = append(h.Weeks, analysis.Week{D: d.Format(time.DateOnly)})
		}
		h.Weeks[len(h.Weeks)-1].Rows = append(h.Weeks[len(h.Weeks)-1].Rows, r)
		seen[r.Symbol] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return h, meta, err
	}
	if len(days) == 0 {
		meta.Missing = []string{"scores"}
		return h, meta, nil
	}
	meta.AsOf = days[len(days)-1]

	// Entry session of each week = the first VNINDEX session after its d.
	type bar struct {
		d time.Time
		c float64
	}
	var idx []bar
	brows, err := p.pool.Query(ctx, `SELECT d, c FROM mkt.ohlcv_daily WHERE symbol = 'VNINDEX' AND d > $1 ORDER BY d`, days[0])
	if err != nil {
		return h, meta, err
	}
	for brows.Next() {
		var b bar
		var c int64
		if err := brows.Scan(&b.d, &c); err != nil {
			brows.Close()
			return h, meta, err
		}
		b.c = float64(c)
		idx = append(idx, b)
	}
	brows.Close()
	if err := brows.Err(); err != nil {
		return h, meta, err
	}
	var sessions []time.Time
	weeks := h.Weeks[:0]
	for i, w := range h.Weeks {
		j := sort.Search(len(idx), func(k int) bool { return idx[k].d.After(days[i]) })
		if j == len(idx) {
			continue // scored after the last stored session: nothing to enter at
		}
		weeks = append(weeks, w)
		sessions = append(sessions, idx[j].d)
		h.Bench = append(h.Bench, idx[j].c)
	}
	h.Weeks = weeks
	if last := idx[len(idx)-1]; len(sessions) > 0 && last.d.After(sessions[len(sessions)-1]) {
		sessions = append(sessions, last.d) // the newest week is marked on the latest session
		h.Bench = append(h.Bench, last.c)
	}
	for _, s := range sessions {
		h.Sessions = append(h.Sessions, s.Format(time.DateOnly))
	}
	if len(sessions) == 0 {
		return h, meta, nil
	}

	syms := make([]string, 0, len(seen))
	for s := range seen {
		syms = append(syms, s)
	}
	// Exact bars at the sessions (Close: entry) plus the last close on or before each
	// session (Last: where a halted or delisted name exits).
	crows, err := p.pool.Query(ctx, `
SELECT y.sym, s.d, o.d, o.c
FROM unnest($1::text[]) AS y(sym)
CROSS JOIN unnest($2::date[]) AS s(d)
CROSS JOIN LATERAL (SELECT d, c FROM mkt.ohlcv_daily WHERE symbol = y.sym AND d <= s.d ORDER BY d DESC LIMIT 1) o`, syms, sessions)
	if err != nil {
		return h, meta, err
	}
	defer crows.Close()
	pos := make(map[string]int, len(sessions))
	for i, s := range h.Sessions {
		pos[s] = i
	}
	h.Last = map[string][]*float64{}
	for crows.Next() {
		var sym string
		var d, barD time.Time
		var c int64
		if err := crows.Scan(&sym, &d, &barD, &c); err != nil {
			return h, meta, err
		}
		if h.Close[sym] == nil {
			h.Close[sym] = make([]*float64, len(sessions))
			h.Last[sym] = make([]*float64, len(sessions))
		}
		k := pos[d.Format(time.DateOnly)]
		h.Last[sym][k] = ptrF(float64(c))
		if barD.Equal(d) {
			h.Close[sym][k] = h.Last[sym][k]
		}
	}
	return h, meta, crows.Err()
}
