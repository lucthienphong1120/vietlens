package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
)

// BoardQuery selects one board: explicit symbols, an exchange, or a basket.
type BoardQuery struct {
	Symbols  []string
	Exchange string
	Basket   string
}

// BoardRow is a symbol with its snapshot (zero Quote fields when there is none yet).
type BoardRow struct {
	Exchange string
	Quote
}

// BoardWire is one row of GET /internal/v1/board.
type BoardWire struct {
	QuoteWire
	Exchange string `json:"x"`
}

// BoardView is the board response body.
type BoardView struct {
	Rows    []BoardWire `json:"rows"`
	Indices []IndexWire `json:"indices"`
	Depth   bool        `json:"depth"` // the tier sees the book (price_board.depth)
}

// Delayed is a symbol's day so far as of a past instant, from mkt.ohlcv_1m.
type Delayed struct {
	TS            time.Time
	O, C, H, L, V int64
}

// BoardStore reads mkt.* for the board (role hm_gateway).
type BoardStore interface {
	Board(ctx context.Context, q BoardQuery) ([]BoardRow, []IndexTick, error)
	Delayed(ctx context.Context, symbols []string, at time.Time) (map[string]Delayed, error)
	TradingDay(ctx context.Context, t time.Time) (day, known bool, err error)
}

// ShapeBoard applies the tier: no book without price_board.depth; without
// realtime quotes, rows newer than the delay show the minute bars as of now−delay
// and drop foreign and last-trade volume. rows is never mutated.
func ShapeBoard(rows []BoardRow, delayed map[string]Delayed, ent entitlement.Entitlements, now time.Time) []BoardWire {
	cut := now.Add(-ent.QuoteDelay)
	out := make([]BoardWire, 0, len(rows))
	for _, r := range rows {
		w := r.Quote.Wire()
		if !ent.BoardDepth {
			w.Bid, w.Ask = nil, nil
		}
		if !ent.RealtimeQuotes {
			w.FBuy, w.FSell, w.LastVol = 0, 0, 0
			if r.TS.After(cut) {
				w.Val, w.Change, w.Pct = 0, 0, 0
				if d, ok := delayed[r.Symbol]; ok {
					w.TS, w.Price, w.Open, w.High, w.Low, w.Vol = d.TS, d.C, d.O, d.H, d.L, d.V
					if w.Ref > 0 {
						w.Change = w.Price - w.Ref
						w.Pct = round2(float64(w.Change) / float64(w.Ref) * 100)
					}
				} else {
					w.TS, w.Price, w.Open, w.High, w.Low, w.Vol = cut, 0, 0, 0, 0, 0
				}
			}
		}
		out = append(out, BoardWire{QuoteWire: w, Exchange: r.Exchange})
	}
	return out
}

const maxBoardSymbols = 200

func parseBoardQuery(r *http.Request) (BoardQuery, bool) {
	q := r.URL.Query()
	set := 0
	var bq BoardQuery
	if v := q.Get("symbols"); v != "" {
		set++
		for _, s := range strings.Split(v, ",") {
			s = strings.ToUpper(strings.TrimSpace(s))
			if !symRe.MatchString(s) {
				return bq, false
			}
			bq.Symbols = append(bq.Symbols, s)
		}
		if len(bq.Symbols) > maxBoardSymbols {
			return bq, false
		}
	}
	if v := q.Get("exchange"); v != "" {
		set++
		bq.Exchange = strings.ToUpper(v)
		if bq.Exchange != "HOSE" && bq.Exchange != "HNX" && bq.Exchange != "UPCOM" {
			return bq, false
		}
	}
	if v := q.Get("basket"); v != "" {
		set++
		bq.Basket = strings.ToLower(v)
		if bq.Basket != "vn30" {
			return bq, false
		}
	}
	return bq, set == 1
}

// BoardHandler serves GET /internal/v1/board?symbols=A,B | exchange=HOSE | basket=vn30.
type BoardHandler struct {
	Store BoardStore
	Now   func() time.Time
	Log   *slog.Logger
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": msg}})
}

func (h *BoardHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q, ok := parseBoardQuery(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "bad_query", "use exactly one of symbols (≤200, ^[A-Z0-9]{3,10}$), exchange (HOSE|HNX|UPCOM) or basket (vn30)")
		return
	}
	p, _ := auth.FromContext(r.Context()) // missing principal → Free (fail closed)
	ent := entitlement.For(p.Tier)
	now := time.Now()
	if h.Now != nil {
		now = h.Now()
	}
	ctx := r.Context()
	rows, idx, err := h.Store.Board(ctx, q)
	var delayed map[string]Delayed
	if err == nil && !ent.RealtimeQuotes {
		cut := now.Add(-ent.QuoteDelay)
		var fresh []string
		for _, row := range rows {
			if row.TS.After(cut) {
				fresh = append(fresh, row.Symbol)
			}
		}
		if len(fresh) > 0 {
			delayed, err = h.Store.Delayed(ctx, fresh, cut)
		}
	}
	day, known, derr := h.Store.TradingDay(ctx, now)
	if err = errors.Join(err, derr); err != nil {
		if !errors.Is(err, context.Canceled) {
			if h.Log != nil {
				h.Log.ErrorContext(ctx, "board load failed", "err", err)
			}
			w.Header().Set("Retry-After", "5")
			writeErr(w, http.StatusServiceUnavailable, "unavailable", "Nguồn dữ liệu đang bảo trì")
		}
		return
	}
	if !known {
		day = TradingDay(now, nil)
	}

	view := BoardView{Rows: ShapeBoard(rows, delayed, ent, now), Indices: make([]IndexWire, 0, len(idx)), Depth: ent.BoardDepth}
	indicesHidden := false
	for _, ix := range idx {
		if !ent.RealtimeQuotes && ix.Time.After(now.Add(-ent.QuoteDelay)) {
			indicesHidden = true // no index history to delay from: leave it out until it is old enough
			continue
		}
		view.Indices = append(view.Indices, ix.Wire())
	}
	var asOf time.Time
	for _, row := range rows {
		if row.TS.After(asOf) {
			asOf = row.TS
		}
	}
	meta := domain.Meta{Freshness: domain.FreshClosed, AsOf: asOf, Source: "dnse", Missing: []string{}}
	if realtimeEnabled && SessionAt(now, day).Live() {
		meta.Freshness = domain.FreshDown
		if now.Sub(asOf) <= 2*time.Minute {
			meta.Freshness = entitlement.Freshness(domain.FreshRealtime, ent)
		}
	}
	if asOf.IsZero() {
		meta.Missing = append(meta.Missing, "quotes")
	}
	if indicesHidden {
		meta.Missing = append(meta.Missing, "indices")
	}
	writeJSON(w, http.StatusOK, domain.Envelope[BoardView]{Data: view, Meta: meta})
}

// PgBoardStore implements BoardStore on the gateway pool.
type PgBoardStore struct{ DB *pgxpool.Pool }

func (s *PgBoardStore) Board(ctx context.Context, q BoardQuery) ([]BoardRow, []IndexTick, error) {
	where, arg := "s.is_vn30", any(nil)
	switch {
	case len(q.Symbols) > 0:
		where, arg = "s.symbol = ANY($1)", q.Symbols
	case q.Exchange != "":
		where, arg = "s.exchange = $1", q.Exchange
	}
	sql := `SELECT s.symbol, s.exchange, q.ts, COALESCE(q.ref,0), COALESCE(q.ceil,0), COALESCE(q.floor,0),
		COALESCE(q.last,0), COALESCE(q.open,0), COALESCE(q.high,0), COALESCE(q.low,0),
		COALESCE(q.total_v,0), COALESCE(q.total_val,0), COALESCE(q.bid,'{}'), COALESCE(q.bid_v,'{}'),
		COALESCE(q.ask,'{}'), COALESCE(q.ask_v,'{}'), COALESCE(q.foreign_buy,0), COALESCE(q.foreign_sell,0),
		COALESCE(q.last_v,0)
		FROM mkt.symbols s LEFT JOIN mkt.quotes_snapshot q ON q.symbol = s.symbol
		WHERE s.status = 'listed' AND ` + where + ` ORDER BY s.symbol`
	args := []any{}
	if arg != nil {
		args = append(args, arg)
	}
	rows, err := s.DB.Query(ctx, sql, args...)
	if err != nil {
		return nil, nil, err
	}
	var out []BoardRow
	for rows.Next() {
		var r BoardRow
		var ts *time.Time
		var bp, bv, ap, av []int64
		if err := rows.Scan(&r.Symbol, &r.Exchange, &ts, &r.Ref, &r.Ceil, &r.Floor, &r.Last, &r.Open, &r.High, &r.Low,
			&r.Vol, &r.Val, &bp, &bv, &ap, &av, &r.FBuy, &r.FSell, &r.LastVol); err != nil {
			rows.Close()
			return nil, nil, err
		}
		if ts != nil {
			r.TS = ts.UTC()
		}
		r.Bid, r.Ask = join(bp, bv), join(ap, av)
		out = append(out, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}

	irows, err := s.DB.Query(ctx, `SELECT i.code, i.ts, i.value, i.change, i.pct, i.total_v, i.total_val,
		COALESCE(i.adv,0), COALESCE(i.dec,0), COALESCE(i.unch,0)
		FROM mkt.index_snapshot i LEFT JOIN mkt.indices x ON x.code = i.code ORDER BY COALESCE(x.sort, 99), i.code`)
	if err != nil {
		return nil, nil, err
	}
	defer irows.Close()
	var idx []IndexTick
	for irows.Next() {
		var ix IndexTick
		var pct float32
		if err := irows.Scan(&ix.Code, &ix.Time, &ix.Value, &ix.Change, &pct, &ix.TotalVol, &ix.TotalVal, &ix.Adv, &ix.Dec, &ix.Unch); err != nil {
			return nil, nil, err
		}
		ix.Pct = round2(float64(pct))
		ix.Time = ix.Time.UTC()
		idx = append(idx, ix)
	}
	return out, idx, irows.Err()
}

// Delayed aggregates the VN trading day's completed 1m bars up to `at`.
func (s *PgBoardStore) Delayed(ctx context.Context, symbols []string, at time.Time) (map[string]Delayed, error) {
	d := at.In(VN)
	dayStart := time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, VN)
	rows, err := s.DB.Query(ctx, `SELECT symbol, max(ts) + interval '1 minute',
		(array_agg(o ORDER BY ts))[1], (array_agg(c ORDER BY ts DESC))[1], max(h), min(l), sum(v)::bigint
		FROM mkt.ohlcv_1m WHERE symbol = ANY($1) AND ts >= $2 AND ts + interval '1 minute' <= $3
		GROUP BY symbol`, symbols, dayStart, at)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Delayed{}
	for rows.Next() {
		var sym string
		var v Delayed
		if err := rows.Scan(&sym, &v.TS, &v.O, &v.C, &v.H, &v.L, &v.V); err != nil {
			return nil, err
		}
		v.TS = v.TS.UTC()
		out[sym] = v
	}
	return out, rows.Err()
}

// TradingDay reads mkt.trading_calendar for t's Vietnam date; known=false when the row is missing.
func (s *PgBoardStore) TradingDay(ctx context.Context, t time.Time) (bool, bool, error) {
	var day bool
	err := s.DB.QueryRow(ctx, `SELECT is_trading FROM mkt.trading_calendar WHERE d = $1`, t.In(VN).Format(time.DateOnly)).Scan(&day)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, false, nil
	}
	return day, err == nil, err
}
