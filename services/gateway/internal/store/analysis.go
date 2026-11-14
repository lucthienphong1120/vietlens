package store

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/horsemoon/gateway/internal/analysis"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
)

// AnalysisStore serves the analysis pages (docs/13 workstream E). Implemented
// on *Postgres; bff handlers reach it through a type assertion on Store.
type AnalysisStore interface {
	// ScoredUniverse is every listed symbol with a score row on the latest scored day.
	ScoredUniverse(ctx context.Context) ([]analysis.Row, domain.Meta, error)
	// Symbols is every listed symbol, for search and quote validation.
	Symbols(ctx context.Context) ([]analysis.Symbol, error)
	// Quotes returns the listed symbols among syms; unknown ones are left out.
	Quotes(ctx context.Context, syms []string) ([]analysis.QuoteInput, error)
	// Fundamentals returns reported quarters and the latest ratios per known symbol.
	Fundamentals(ctx context.Context, syms []string) (map[string]analysis.FinInput, error)
	Flows(ctx context.Context, symbol string, n int) ([]domain.FlowDay, error)
	Company(ctx context.Context, symbol string, now time.Time) (domain.Company, error)
	StockNews(ctx context.Context, symbol string, before time.Time, n int) ([]domain.StockNews, error)
}

// ScreenerHistoryStore serves the screener backtest. It is separate from
// AnalysisStore so the other analysis routes do not depend on it.
type ScreenerHistoryStore interface {
	ScreenerHistory(ctx context.Context) (analysis.History, domain.Meta, error)
}

var (
	_ AnalysisStore        = (*Postgres)(nil)
	_ ScreenerHistoryStore = (*Postgres)(nil)
)

func round1(v float64) float64 { return math.Round(v*10) / 10 }

const universeSQL = `
WITH sd AS (SELECT max(d) AS d FROM mkt.scores_daily WHERE verdict IS NOT NULL AND stage IS NOT NULL),
sw AS (SELECT DISTINCT ON (sector_code) sector_code, phase, foreign_net FROM mkt.sector_waves ORDER BY sector_code, d DESC),
rq AS (SELECT DISTINCT ON (symbol) symbol, pe::float8, pb::float8, (roe * 100)::float8 AS roe, (eps_yoy * 100)::float8 AS eps_yoy
       FROM mkt.ratios_quarterly ORDER BY symbol, period DESC)
SELECT y.symbol, y.name, y.exchange, y.is_vn30, COALESCE(sec.name_vi, ''), COALESCE(sec.slug, sec.code, ''), COALESCE(sw.phase, ''),
       COALESCE(y.icb_l1, ''), COALESCE(y.icb_l2, ''), COALESCE(y.icb_l3, ''),
       b.d, b.c, pb.c,
       q.ts, q.last, q.ref, q.total_v,
       sc.tech, sc.fund, sc.flow, sc.macro, sc.news, sc.risk,
       COALESCE(sc.convergence,0), COALESCE(sc.early_score,0), sc.verdict, sc.stage,
       COALESCE(sc.rs_ratio,0)::float8, COALESCE(sc.rs_momentum,0)::float8, COALESCE(sc.vol_x,0)::float8, sc.pivot_dist::float8,
       ind.pivot, rq.pe, rq.pb, rq.roe, rq.eps_yoy, sw.foreign_net,
       dm.ts, dm.c
FROM sd
JOIN mkt.scores_daily sc ON sc.d = sd.d AND sc.verdict IS NOT NULL AND sc.stage IS NOT NULL
JOIN mkt.symbols y ON y.symbol = sc.symbol AND y.status = 'listed'
JOIN LATERAL (SELECT d, c FROM mkt.ohlcv_daily o WHERE o.symbol = y.symbol ORDER BY d DESC LIMIT 1) b ON true
LEFT JOIN LATERAL (SELECT c FROM mkt.ohlcv_daily o WHERE o.symbol = y.symbol AND o.d < b.d ORDER BY d DESC LIMIT 1) pb ON true
LEFT JOIN LATERAL (SELECT pivot FROM mkt.indicators_daily i WHERE i.symbol = y.symbol ORDER BY d DESC LIMIT 1) ind ON true
LEFT JOIN mkt.sectors sec ON sec.code = y.sector_code
LEFT JOIN sw ON sw.sector_code = y.sector_code
LEFT JOIN rq ON rq.symbol = y.symbol
LEFT JOIN mkt.quotes_snapshot q ON q.symbol = y.symbol` + snapTradingDaySQL + `
LEFT JOIN LATERAL (` + delayedBarSQL + `) dm ON true
ORDER BY y.symbol`

func pctChange(c int64, prev *int64) float64 {
	if prev == nil || *prev == 0 {
		return 0
	}
	return round2(float64(c-*prev) / float64(*prev) * 100)
}

// snapTradingDaySQL keeps a quotes_snapshot row only when its Vietnam date is a trading
// day: mkt.trading_calendar when it has the date, else Monday–Friday (realtime.TradingDay).
// A stray weekend or holiday snapshot would otherwise turn the whole screen "intraday".
const snapTradingDaySQL = ` AND COALESCE(
  (SELECT c.is_trading FROM mkt.trading_calendar c WHERE c.d = (q.ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
  EXTRACT(ISODOW FROM q.ts AT TIME ZONE 'Asia/Ho_Chi_Minh') < 6)`

// liveAfter keeps a realtime snapshot only when it is from a later trading
// day than the last stored bar (Asia/Ho_Chi_Minh dates).
func liveAfter(barDay time.Time, ts *time.Time, last, ref, vol *int64) *analysis.RTQuote {
	if ts == nil || last == nil {
		return nil
	}
	day := ts.In(vnTZ).Format(time.DateOnly)
	if day <= barDay.Format(time.DateOnly) {
		return nil
	}
	q := &analysis.RTQuote{TS: *ts, Last: *last}
	if ref != nil {
		q.Ref = *ref
	}
	if vol != nil {
		q.TotalV = *vol
	}
	return q
}

// delayedLag is how old a 1-minute bar must be (by its start) for a tier without
// realtime quotes: quote_delay_sec plus the bar's own minute.
var delayedLag = fmt.Sprintf("%d seconds",
	int((entitlement.For(entitlement.Free).QuoteDelay + time.Minute).Seconds()))

// delayedBarSQL selects today's latest 1-minute bar of y.symbol that closed at least
// the Free delay ago; "today" = any day after the last stored daily bar b.d.
// $1 is delayedLag.
const delayedBarSQL = `SELECT m.ts, m.c FROM mkt.ohlcv_1m m
	WHERE m.symbol = y.symbol
	  AND m.ts >= ((b.d + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
	  AND m.ts <= now() - $1::interval
	ORDER BY m.ts DESC LIMIT 1`

// delayedQuote turns that bar into a quote dated at the bar's close. Its reference
// is today's (the live snapshot's) or else the last daily close.
func delayedQuote(ts *time.Time, c *int64, live *analysis.RTQuote, lastClose int64) *analysis.RTQuote {
	if ts == nil || c == nil || *c <= 0 {
		return nil
	}
	ref := lastClose
	if live != nil && live.Ref > 0 {
		ref = live.Ref
	}
	return &analysis.RTQuote{TS: ts.Add(time.Minute), Last: *c, Ref: ref}
}

var vnTZ = func() *time.Location {
	if l, err := time.LoadLocation("Asia/Ho_Chi_Minh"); err == nil {
		return l
	}
	return time.FixedZone("ICT", 7*3600)
}()

func (p *Postgres) ScoredUniverse(ctx context.Context) ([]analysis.Row, domain.Meta, error) {
	rows, err := p.pool.Query(ctx, universeSQL, delayedLag)
	if err != nil {
		return nil, domain.Meta{}, err
	}
	defer rows.Close()
	out := []analysis.Row{}
	var asOf time.Time
	for rows.Next() {
		var (
			r                 analysis.Row
			d                 time.Time
			c                 int64
			prev              *int64
			qts               *time.Time
			qlast, qref, qvol *int64
			sc                [6]*int16
			verdict, stage    string
			pivot             *int64
			foreignNet        *int64
			dts               *time.Time
			dc                *int64
		)
		if err := rows.Scan(&r.Symbol, &r.Name, &r.Exchange, &r.VN30, &r.Sector, &r.SectorID, &r.Phase,
			&r.ICB[0], &r.ICB[1], &r.ICB[2],
			&d, &c, &prev, &qts, &qlast, &qref, &qvol,
			&sc[0], &sc[1], &sc[2], &sc[3], &sc[4], &sc[5], &r.Convergence, &r.Early, &verdict, &stage,
			&r.RS[0], &r.RS[1], &r.VolX, &r.PivotDist, &pivot, &r.PE, &r.PB, &r.ROE, &r.EPSG, &foreignNet, &dts, &dc); err != nil {
			return nil, domain.Meta{}, err
		}
		if r.Verdict, r.Stage, err = verdictStage(r.Symbol, verdict, stage); err != nil {
			return nil, domain.Meta{}, err
		}
		r.Scores, r.MissingScores = scoreList(sc)
		r.Price, r.Change = float64(c)/1000, pctChange(c, prev)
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
		r.Live = liveAfter(d, qts, qlast, qref, qvol)
		r.Delayed = delayedQuote(dts, dc, r.Live, c)
		if d.After(asOf) {
			asOf = d
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, domain.Meta{}, err
	}
	meta := domain.Meta{Freshness: domain.FreshClosed, AsOf: asOf, Source: "db", Missing: []string{}}
	if len(out) == 0 {
		meta.Missing = []string{"scores"}
	}
	return out, meta, nil
}

// verdictStage validates a stored verdict/stage pair and returns the verdict
// and the stage's display label (shared by the live and the historical screen).
func verdictStage(symbol, verdict, stage string) (string, string, error) {
	st := domain.Stage(stage)
	if !st.Valid() || !domain.Verdict(verdict).Valid() {
		return "", "", fmt.Errorf("universe %s: bad verdict/stage %q/%q", symbol, verdict, stage)
	}
	return verdict, st.Label(), nil
}

func ptrF(v float64) *float64 { return &v }

// scoreList turns six nullable analyst scores into the wire list plus the
// indexes that had no data (0 there is a placeholder, flagged, never shown as a score).
func scoreList(sc [6]*int16) ([]int, []int) {
	out := make([]int, 6)
	var missing []int
	for i, v := range sc {
		if v == nil {
			missing = append(missing, i)
			continue
		}
		out[i] = int(*v)
	}
	return out, missing
}

func (p *Postgres) Symbols(ctx context.Context) ([]analysis.Symbol, error) {
	rows, err := p.pool.Query(ctx, `SELECT y.symbol, y.name, y.exchange, COALESCE(sec.name_vi, ''), y.is_vn30
		FROM mkt.symbols y LEFT JOIN mkt.sectors sec ON sec.code = y.sector_code
		WHERE y.status = 'listed' ORDER BY y.symbol`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (analysis.Symbol, error) {
		var s analysis.Symbol
		err := r.Scan(&s.Symbol, &s.Name, &s.Exchange, &s.Sector, &s.VN30)
		return s, err
	})
}

func (p *Postgres) Quotes(ctx context.Context, syms []string) ([]analysis.QuoteInput, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT y.symbol, y.name, y.exchange, COALESCE(sec.name_vi, ''), y.is_vn30,
		       b.d, b.c, b.v, pb.c, q.ts, q.last, q.ref, q.total_v, dm.ts, dm.c
		FROM mkt.symbols y
		LEFT JOIN mkt.sectors sec ON sec.code = y.sector_code
		LEFT JOIN LATERAL (SELECT d, c, v FROM mkt.ohlcv_daily o WHERE o.symbol = y.symbol ORDER BY d DESC LIMIT 1) b ON true
		LEFT JOIN LATERAL (SELECT c FROM mkt.ohlcv_daily o WHERE o.symbol = y.symbol AND o.d < b.d ORDER BY d DESC LIMIT 1) pb ON true
		LEFT JOIN mkt.quotes_snapshot q ON q.symbol = y.symbol`+snapTradingDaySQL+`
		LEFT JOIN LATERAL (`+strings.Replace(delayedBarSQL, "$1", "$2", 1)+`) dm ON true
		WHERE y.symbol = ANY($1) AND y.status = 'listed'
		ORDER BY array_position($1, y.symbol)`, syms, delayedLag)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []analysis.QuoteInput
	for rows.Next() {
		var (
			q                 analysis.QuoteInput
			d                 *time.Time
			c, v, prev        *int64
			qts               *time.Time
			qlast, qref, qvol *int64
			dts               *time.Time
			dc                *int64
		)
		if err := rows.Scan(&q.Symbol, &q.Name, &q.Exchange, &q.Sector, &q.VN30, &d, &c, &v, &prev, &qts, &qlast, &qref, &qvol, &dts, &dc); err != nil {
			return nil, err
		}
		if d != nil {
			q.D, q.Close, q.Volume = *d, *c, *v
			if prev != nil {
				q.PrevClose = *prev
			}
		}
		q.RT = liveAfter(q.D, qts, qlast, qref, qvol)
		q.Delayed = delayedQuote(dts, dc, q.RT, q.Close)
		out = append(out, q)
	}
	return out, rows.Err()
}

func (p *Postgres) Fundamentals(ctx context.Context, syms []string) (map[string]analysis.FinInput, error) {
	out := map[string]analysis.FinInput{}
	rows, err := p.pool.Query(ctx, `
		SELECT y.symbol, COALESCE(y.shares_out, 0), COALESCE(b.c, 0),
		       r.period, r.pe::float8, r.pb::float8, (r.roe * 100)::float8, (r.roa * 100)::float8, r.eps::float8,
		       (r.eps_yoy * 100)::float8, (r.rev_yoy * 100)::float8, r.debt_equity::float8
		FROM mkt.symbols y
		LEFT JOIN LATERAL (SELECT c FROM mkt.ohlcv_daily o WHERE o.symbol = y.symbol ORDER BY d DESC LIMIT 1) b ON true
		LEFT JOIN LATERAL (SELECT * FROM mkt.ratios_quarterly q WHERE q.symbol = y.symbol ORDER BY period DESC LIMIT 1) r ON true
		WHERE y.symbol = ANY($1)`, syms)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var (
			sym       string
			shares, c int64
			period    *string
			rt        analysis.Ratios
		)
		if err := rows.Scan(&sym, &shares, &c, &period, &rt.PE, &rt.PB, &rt.ROE, &rt.ROA, &rt.EPS, &rt.EPSYoY, &rt.RevYoY, &rt.DebtEquity); err != nil {
			rows.Close()
			return nil, err
		}
		in := analysis.FinInput{Price: float64(c), SharesOut: float64(shares)}
		if period != nil {
			rt.Period = *period
			in.Ratios = &rt
		}
		out[sym] = in
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Quarterly rows only (2026Q3; annual rows are 2025Y), VCI item codes mapped
	// to the names analysis.BuildFundamentals reads (docs/13 §3.1).
	rows, err = p.pool.Query(ctx, `
		SELECT symbol, period, statement, item_code, value::float8
		FROM mkt.financial_statements
		WHERE symbol = ANY($1) AND statement IN ('IS', 'BS', 'CF') AND period ~ '^[0-9]{4}Q[1-4]$'
		  AND item_code = ANY($2)
		ORDER BY symbol, period`, syms, vciCodes())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var sym, period, stmt, code string
		var v float64
		if err := rows.Scan(&sym, &period, &stmt, &code, &v); err != nil {
			return nil, err
		}
		in, ok := out[sym]
		key, known := vciItems[stmt+"."+code]
		if !ok || !known {
			continue
		}
		if n := len(in.Quarters); n == 0 || in.Quarters[n-1].Period != period {
			in.Quarters = append(in.Quarters, analysis.QuarterItems{Period: period, Items: map[string]float64{}})
		}
		items := in.Quarters[len(in.Quarters)-1].Items
		if key.sum {
			items[key.name] += v
		} else if _, set := items[key.name]; !set || key.primary {
			items[key.name] = v
		}
		out[sym] = in
	}
	return out, rows.Err()
}

// vciItem maps one VCI financial_statements code (WS-A keeps them raw) to the
// name BuildFundamentals reads. sum: several codes add up (debt = short +
// long-term borrowings); primary: wins over a fallback code (isa3 over isb38).
type vciItem struct {
	name         string
	sum, primary bool
}

var vciItems = map[string]vciItem{
	"IS.isa3":  {name: "IS.revenue", primary: true}, // net sales
	"IS.isb38": {name: "IS.revenue"},                // banks: total operating income
	"IS.isa5":  {name: "IS.gross_profit"},
	"IS.isa16": {name: "IS.pbt"},
	"IS.isa22": {name: "IS.net_profit"}, // attributable to the parent
	"BS.bsa53": {name: "BS.total_assets"},
	"BS.bsa2":  {name: "BS.cash"},
	"BS.bsa56": {name: "BS.debt", sum: true}, // short-term borrowings
	"BS.bsa71": {name: "BS.debt", sum: true}, // long-term borrowings
	"BS.bsa78": {name: "BS.equity"},
	"CF.cfa18": {name: "CF.cfo"},
	"CF.cfa19": {name: "CF.capex"}, // negative
}

func vciCodes() []string {
	seen := map[string]bool{}
	var out []string
	for k := range vciItems {
		code := k[strings.IndexByte(k, '.')+1:]
		if !seen[code] {
			seen[code] = true
			out = append(out, code)
		}
	}
	return out
}

func (p *Postgres) exists(ctx context.Context, symbol string) error {
	var one int
	err := p.pool.QueryRow(ctx, `SELECT 1 FROM mkt.symbols WHERE symbol = $1`, symbol).Scan(&one)
	if err == pgx.ErrNoRows {
		return ErrNotFound
	}
	return err
}

func (p *Postgres) Flows(ctx context.Context, symbol string, n int) ([]domain.FlowDay, error) {
	if err := p.exists(ctx, symbol); err != nil {
		return nil, err
	}
	rows, err := p.pool.Query(ctx, `SELECT d, COALESCE(foreign_net_val, 0), COALESCE(prop_net_val, 0)
		FROM mkt.flows_daily WHERE symbol = $1 ORDER BY d DESC LIMIT $2`, symbol, n)
	if err != nil {
		return nil, err
	}
	days, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (domain.FlowDay, error) {
		var d time.Time
		var f, pr int64
		err := r.Scan(&d, &f, &pr)
		return domain.FlowDay{D: d.Format("02/01"), Foreign: round1(float64(f) / 1e9), Prop: round1(float64(pr) / 1e9)}, err
	})
	if err != nil {
		return nil, err
	}
	for i, j := 0, len(days)-1; i < j; i, j = i+1, j-1 {
		days[i], days[j] = days[j], days[i]
	}
	return days, nil
}

var holderTypes = map[string]string{
	"state": "Nhà nước", "foreign": "Tổ chức nước ngoài", "insider": "Nội bộ",
	"institution": "Tổ chức trong nước", "other": "Khác",
}

var actionTypes = map[string]string{
	"cash_dividend": "Cổ tức tiền mặt", "stock_dividend": "Cổ tức cổ phiếu", "bonus": "Thưởng cổ phiếu",
	"rights": "Phát hành quyền mua", "split": "Chia tách cổ phiếu", "agm": "Đại hội cổ đông",
	"bond": "Phát hành trái phiếu", "listing": "Niêm yết bổ sung",
}

// thousands formats 1500 as "1.500" (Vietnamese grouping).
func thousands(n int64) string {
	s := fmt.Sprintf("%d", n)
	var b strings.Builder
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte('.')
		}
		b.WriteRune(c)
	}
	return b.String()
}

func (p *Postgres) Company(ctx context.Context, symbol string, now time.Time) (domain.Company, error) {
	if err := p.exists(ctx, symbol); err != nil {
		return domain.Company{}, err
	}
	c := domain.Company{Holders: []domain.Holder{}, Actions: []domain.CorpAction{}}

	var pr domain.Profile
	var est *time.Time
	var overview, website *string
	var employees *int32
	err := p.pool.QueryRow(ctx, `SELECT overview, website, established, employees FROM mkt.company_profile WHERE symbol = $1`, symbol).
		Scan(&overview, &website, &est, &employees)
	switch {
	case err == pgx.ErrNoRows:
	case err != nil:
		return c, err
	default:
		if overview != nil {
			pr.Overview = *overview
		}
		if website != nil {
			pr.Website = *website
		}
		if est != nil {
			pr.Established = est.Format("02/01/2006")
		}
		if employees != nil {
			pr.Employees = int(*employees)
		}
		c.Profile = &pr
	}

	rows, err := p.pool.Query(ctx, `SELECT name, type, pct::float8, chg::float8 FROM mkt.shareholders WHERE symbol = $1 ORDER BY pct DESC, name LIMIT 10`, symbol)
	if err != nil {
		return c, err
	}
	c.Holders, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (domain.Holder, error) {
		var h domain.Holder
		err := r.Scan(&h.Name, &h.Type, &h.Pct, &h.Chg)
		if l, ok := holderTypes[h.Type]; ok {
			h.Type = l
		}
		h.Pct, h.Chg = round2(h.Pct), round2(h.Chg)
		return h, err
	})
	if err != nil {
		return c, err
	}

	rows, err = p.pool.Query(ctx, `SELECT ex_date, type, ratio::float8, cash, detail FROM mkt.corporate_actions
		WHERE symbol = $1 ORDER BY ex_date DESC LIMIT 12`, symbol)
	if err != nil {
		return c, err
	}
	today := now.In(vnTZ).Format(time.DateOnly)
	c.Actions, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (domain.CorpAction, error) {
		var (
			d      time.Time
			typ    string
			ratio  *float64
			cash   *int64
			detail *string
		)
		err := r.Scan(&d, &typ, &ratio, &cash, &detail)
		a := domain.CorpAction{Date: d.Format("02/01/2006"), Type: typ, Status: "Hoàn tất"}
		if l, ok := actionTypes[typ]; ok {
			a.Type = l
		}
		switch {
		case detail != nil && *detail != "":
			a.Detail = *detail
		case cash != nil:
			a.Detail = thousands(*cash) + " ₫ / cổ phiếu"
		case ratio != nil:
			a.Detail = fmt.Sprintf("Tỷ lệ %s%%", strings.TrimSuffix(strings.TrimRight(fmt.Sprintf("%.2f", *ratio*100), "0"), "."))
		}
		if d.Format(time.DateOnly) > today {
			a.Status = "Sắp tới"
		}
		return a, err
	})
	return c, err
}

func sentimentKey(s *float64) string {
	switch {
	case s == nil:
		return "neu"
	case *s > sentimentCut:
		return "pos"
	case *s < -sentimentCut:
		return "neg"
	}
	return "neu"
}

var impactLabels = map[int16]string{1: "Tác động thấp", 2: "Tác động vừa", 3: "Tác động cao"}

// StockNews lists a symbol's news published up to `before` (news.delay_sec: Free sees items 1 h late).
func (p *Postgres) StockNews(ctx context.Context, symbol string, before time.Time, n int) ([]domain.StockNews, error) {
	if err := p.exists(ctx, symbol); err != nil {
		return nil, err
	}
	rows, err := p.pool.Query(ctx, `
		SELECT COALESCE(n.slug, n.id::text), n.title, COALESCE(n.body_text, ''), n.sentiment::float8, COALESCE(n.category, ''),
		       n.impact, n.published_at, n.source, n.url,
		       ARRAY(SELECT s.symbol FROM mkt.news_symbols s WHERE s.news_id = n.id ORDER BY s.symbol)
		FROM mkt.news n
		WHERE n.id IN (SELECT news_id FROM mkt.news_symbols WHERE symbol = $1) AND n.published_at <= $3
		ORDER BY n.published_at DESC LIMIT $2`, symbol, n, before)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (domain.StockNews, error) {
		var (
			it        domain.StockNews
			sentiment *float64
			impact    *int16
		)
		err := r.Scan(&it.Slug, &it.Title, &it.Summary, &sentiment, &it.Category, &impact, &it.PublishedAt, &it.Source, &it.URL, &it.Symbols)
		it.Sentiment = sentimentKey(sentiment)
		if impact != nil {
			it.Impact = impactLabels[*impact]
		}
		return it, err
	})
}
