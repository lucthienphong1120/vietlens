package store

import (
	"context"
	"encoding/json"
	"time"

	"github.com/horsemoon/gateway/internal/analysis"
	"github.com/horsemoon/gateway/internal/domain"
)

// ScreenerStore serves the Hiệu suất / Tích lũy / Hồi & Điều chỉnh screens (docs/14). Implemented
// on *Postgres; bff reaches it through a type assertion on Store.
type ScreenerStore interface {
	// ScreenerRows is every listed symbol with a screener_daily row on the latest screener day,
	// with its indicators, today's snapshot and book, and the delayed 1-minute bar.
	ScreenerRows(ctx context.Context) ([]analysis.ScrInput, domain.Meta, error)
}

var _ ScreenerStore = (*Postgres)(nil)

// emptyBook is true when the book side has depth data and it sums to 0. An empty array
// (no depth data) is not a locked limit.
func emptyBook(col string) string {
	return `COALESCE((cardinality(` + col + `) > 0 AND COALESCE((SELECT sum(x) FROM unnest(` + col + `) x), 0) = 0), false)`
}

var screenerSQL = `
WITH sd AS (SELECT max(d) AS d, (SELECT max(o.d) FROM mkt.ohlcv_daily o) AS mkt_d FROM mkt.screener_daily)
SELECT y.symbol, y.name, y.exchange, y.is_vn30, COALESCE(sec.short, sec.name_vi, ''), COALESCE(sec.slug, sec.code, ''),
       s.d, b.d, b.c, COALESCE(sd.mkt_d > sd.d, false),
       COALESCE(s.c, 0), COALESCE(s.ref, 0), COALESCE(s.ceil, 0), COALESCE(s.floor, 0),
       s.r1, s.r5, s.r21, s.r63, s.rytd, s.a5, s.a21, s.a63, s.ytd_base, s.ytd_n::int, s.sigma63,
       COALESCE(s.active20, 0)::int, COALESCE(s.ceil5, 0)::int, COALESCE(s.floor5, 0)::int,
       COALESCE(s.locked3, false), COALESCE(s.band_breach, false), s.spark,
       COALESCE(s.box_n, 20)::int, s.box_from, s.box_hh, s.box_ll, s.box_width, s.er, s.vol_boost, s.cmf, s.udv, s.pre60,
       s.fails, s.trig_up,
       COALESCE(s.chk_box, false), COALESCE(s.chk_er, false), COALESCE(s.chk_vol, false), COALESCE(s.chk_fails, false),
       s.dip5, s.dip21, s.dip63, s.bounce5, s.bounce21, s.bounce63, s.pos5, s.pos21, s.pos63, s.swings,
       s.sup_level, COALESCE(s.sup_kind, ''), s.sup_touches::int, s.sup_dist, s.min_l5, s.b_strength, s.close_loc,
       ind.ma50, ind.ma200, ind.rsi14, ind.atr14, ind.vol_ratio20, COALESCE(ind.value20, 0)::float8,
       q.ts, q.last, q.ref, q.total_v, COALESCE(q.ceil, 0), COALESCE(q.floor, 0),
       ` + emptyBook("q.ask_v") + `, ` + emptyBook("q.bid_v") + `,
       dm.ts, dm.c,
       EXISTS (SELECT 1 FROM mkt.corporate_actions ca WHERE ca.symbol = y.symbol
               AND ca.ex_date = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
               AND ca.type IN ('cash_dividend', 'stock_dividend', 'bonus', 'rights'))
FROM sd
JOIN mkt.screener_daily s ON s.d = sd.d
JOIN mkt.symbols y ON y.symbol = s.symbol AND y.status = 'listed'
JOIN LATERAL (SELECT d, c FROM mkt.ohlcv_daily o WHERE o.symbol = y.symbol ORDER BY d DESC LIMIT 1) b ON true
LEFT JOIN mkt.indicators_daily ind ON ind.symbol = s.symbol AND ind.d = s.d
LEFT JOIN mkt.sectors sec ON sec.code = y.sector_code
LEFT JOIN mkt.quotes_snapshot q ON q.symbol = y.symbol` + snapTradingDaySQL + `
LEFT JOIN LATERAL (` + delayedBarSQL + `) dm ON true
ORDER BY y.symbol`

func (p *Postgres) ScreenerRows(ctx context.Context) ([]analysis.ScrInput, domain.Meta, error) {
	rows, err := p.pool.Query(ctx, screenerSQL, delayedLag)
	if err != nil {
		return nil, domain.Meta{}, err
	}
	defer rows.Close()
	out := []analysis.ScrInput{}
	var asOf time.Time
	stale := false
	for rows.Next() {
		var (
			in                analysis.ScrInput
			barC              int64
			rowStale          bool
			spark, fails, sw  []byte
			qts, dts          *time.Time
			qlast, qref, qvol *int64
			dc                *int64
		)
		if err := rows.Scan(&in.Symbol, &in.Name, &in.Exchange, &in.VN30, &in.Sector, &in.SectorID,
			&in.D, &in.BarD, &barC, &rowStale,
			&in.C, &in.Ref, &in.Ceil, &in.Floor,
			&in.R1, &in.R5, &in.R21, &in.R63, &in.RYTD, &in.A5, &in.A21, &in.A63, &in.YtdBase, &in.YtdN, &in.Sigma63,
			&in.Active20, &in.Ceil5, &in.Floor5, &in.Locked3, &in.BandBreach, &spark,
			&in.BoxN, &in.BoxFrom, &in.BoxHH, &in.BoxLL, &in.BoxWidth, &in.ER, &in.VolBoost, &in.CMF, &in.UDV, &in.Pre60,
			&fails, &in.TrigUp,
			&in.ChkBox, &in.ChkER, &in.ChkVol, &in.ChkFails,
			&in.Dip5, &in.Dip21, &in.Dip63, &in.Bounce5, &in.Bounce21, &in.Bounce63, &in.Pos5, &in.Pos21, &in.Pos63, &sw,
			&in.SupLevel, &in.SupKind, &in.SupTouches, &in.SupDist, &in.MinL5, &in.BStrength, &in.CloseLoc,
			&in.MA50, &in.MA200, &in.RSI14, &in.ATR14, &in.VolRatio20, &in.Value20,
			&qts, &qlast, &qref, &qvol, &in.SnapCeil, &in.SnapFloor, &in.AskEmpty, &in.BidEmpty,
			&dts, &dc, &in.ExToday); err != nil {
			return nil, domain.Meta{}, err
		}
		if in.Spark, err = jsonList[int64](spark); err != nil {
			return nil, domain.Meta{}, err
		}
		if in.Swings, err = jsonList[analysis.ScrSwing](sw); err != nil {
			return nil, domain.Meta{}, err
		}
		in.FailsUp, in.FailsDn = []string{}, []string{}
		if len(fails) > 0 {
			var f struct {
				Up []string `json:"up"`
				Dn []string `json:"dn"`
			}
			if err := json.Unmarshal(fails, &f); err != nil {
				return nil, domain.Meta{}, err
			}
			if f.Up != nil {
				in.FailsUp = f.Up
			}
			if f.Dn != nil {
				in.FailsDn = f.Dn
			}
		}
		in.Live = liveAfter(in.BarD, qts, qlast, qref, qvol)
		in.Delayed = delayedQuote(dts, dc, in.Live, barC)
		stale = stale || rowStale
		if in.D.After(asOf) {
			asOf = in.D
		}
		out = append(out, in)
	}
	if err := rows.Err(); err != nil {
		return nil, domain.Meta{}, err
	}
	meta := domain.Meta{Freshness: domain.FreshClosed, AsOf: asOf, Source: "db", Missing: []string{}}
	if len(out) == 0 {
		meta.Missing = []string{"screeners"}
	} else if stale {
		meta.Missing = []string{"screeners_stale"}
	}
	return out, meta, nil
}

// jsonList decodes a JSONB array; NULL and "null" give an empty non-nil slice.
func jsonList[T any](raw []byte) ([]T, error) {
	out := []T{}
	if len(raw) == 0 {
		return out, nil
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	if out == nil {
		out = []T{}
	}
	return out, nil
}

// StockWave is one weekly RRG point of a ticker (mkt.stock_waves).
type StockWave struct {
	D     time.Time
	RS    float64
	Mom   float64
	Phase string
}

// StockWaveStore serves the ticker RRG tails. Implemented on *Postgres; bff reaches it through a
// type assertion on Store.
type StockWaveStore interface {
	// StockWaves is each ticker's last 12 weekly points, newest first. Tickers whose newest point
	// is older than the latest wave date (halted, delisted) are left out.
	StockWaves(ctx context.Context) (map[string][]StockWave, error)
}

var _ StockWaveStore = (*Postgres)(nil)

func (p *Postgres) StockWaves(ctx context.Context) (map[string][]StockWave, error) {
	rows, err := p.pool.Query(ctx, `
SELECT symbol, d, rs_ratio::float8, rs_momentum::float8, COALESCE(phase, '')
FROM (
  SELECT *, row_number() OVER (PARTITION BY symbol ORDER BY d DESC) AS rn,
         max(d) OVER (PARTITION BY symbol) AS newest
  FROM mkt.stock_waves
) w
WHERE rn <= 12 AND newest = (SELECT max(d) FROM mkt.stock_waves)
ORDER BY symbol, d DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]StockWave{}
	for rows.Next() {
		var sym string
		var w StockWave
		if err := rows.Scan(&sym, &w.D, &w.RS, &w.Mom, &w.Phase); err != nil {
			return nil, err
		}
		out[sym] = append(out[sym], w)
	}
	return out, rows.Err()
}
