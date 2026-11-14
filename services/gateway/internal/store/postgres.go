package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/horsemoon/gateway/internal/domain"
)

// Postgres serves stock detail and bars from mkt.*; Overview still comes from
// the embedded Memory fixture until market-wide tables are populated.
type Postgres struct {
	*Memory
	pool *pgxpool.Pool
}

func NewPostgres(ctx context.Context, url string) (*Postgres, error) {
	mem, err := NewMemory()
	if err != nil {
		return nil, err
	}
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, fmt.Errorf("store: connect: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("store: ping: %w", err)
	}
	return &Postgres{Memory: mem, pool: pool}, nil
}

func (p *Postgres) Close() { p.pool.Close() }

func (p *Postgres) symbol(ctx context.Context, symbol string) (symbolRow, error) {
	s := symbolRow{}
	err := p.pool.QueryRow(ctx, `SELECT y.symbol, y.name, y.exchange, y.is_vn30, COALESCE(sec.name_vi, ''),
		COALESCE(sec.slug, sec.code, ''),
		COALESCE((SELECT phase FROM mkt.sector_waves w WHERE w.sector_code = y.sector_code ORDER BY d DESC LIMIT 1), ''),
		(SELECT pivot FROM mkt.indicators_daily i WHERE i.symbol = y.symbol ORDER BY d DESC LIMIT 1)
		FROM mkt.symbols y LEFT JOIN mkt.sectors sec ON sec.code = y.sector_code WHERE y.symbol=$1`, symbol).
		Scan(&s.Symbol, &s.Name, &s.Exchange, &s.VN30, &s.Sector, &s.SectorID, &s.Phase, &s.Pivot)
	if errors.Is(err, pgx.ErrNoRows) {
		return s, ErrNotFound
	}
	return s, err
}

func (p *Postgres) Stock(ctx context.Context, symbol string) (domain.StockView, domain.Meta, error) {
	sym, err := p.symbol(ctx, symbol)
	if err != nil {
		return domain.StockView{}, domain.Meta{}, err
	}
	rows, err := p.pool.Query(ctx, `SELECT d,o,h,l,c,v FROM mkt.ohlcv_daily WHERE symbol=$1 ORDER BY d DESC LIMIT 2`, symbol)
	if err != nil {
		return domain.StockView{}, domain.Meta{}, err
	}
	bars, err := scanBars(rows)
	if err != nil {
		return domain.StockView{}, domain.Meta{}, err
	}
	if len(bars) == 0 {
		return domain.StockView{}, domain.Meta{}, ErrNotFound
	}
	last, prev := bars[0], barRow{}
	if len(bars) > 1 {
		prev = bars[1]
	}

	var sc scoreRow
	err = p.pool.QueryRow(ctx, `SELECT tech, fund, flow, macro,
		news, risk, COALESCE(convergence,0), COALESCE(early_score,0), verdict, stage, plan,
		rationale, COALESCE(rs_ratio,0)::float8, COALESCE(rs_momentum,0)::float8, vol_x::float8, pivot_dist::float8
		FROM mkt.scores_daily WHERE symbol=$1 AND d<=$2 AND verdict IS NOT NULL AND stage IS NOT NULL
		ORDER BY d DESC LIMIT 1`, symbol, last.T).
		Scan(&sc.Scores[0], &sc.Scores[1], &sc.Scores[2], &sc.Scores[3], &sc.Scores[4], &sc.Scores[5],
			&sc.Convergence, &sc.EarlyScore, &sc.Verdict, &sc.Stage, &sc.Plan,
			&sc.Rationale, &sc.RS[0], &sc.RS[1], &sc.VolX, &sc.PivotDist)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return buildStockView(sym, last, prev, nil)
	case err != nil:
		return domain.StockView{}, domain.Meta{}, err
	}
	return buildStockView(sym, last, prev, &sc)
}

func (p *Postgres) Bars(ctx context.Context, symbol, tf string, from time.Time) (domain.BarsColumnar, domain.Meta, error) {
	if _, err := p.symbol(ctx, symbol); err != nil {
		return domain.BarsColumnar{}, domain.Meta{}, err
	}
	q := `SELECT d,o,h,l,c,v FROM mkt.ohlcv_daily WHERE symbol=$1 AND d>=$2 ORDER BY d`
	if tf == "1m" {
		q = `SELECT ts,o,h,l,c,v FROM mkt.ohlcv_1m WHERE symbol=$1 AND ts>=$2 ORDER BY ts`
	} else if tf == "1H" {
		q = `SELECT ts,o,h,l,c,v FROM mkt.ohlcv_1h WHERE symbol=$1 AND ts>=$2 ORDER BY ts`
	}
	rows, err := p.pool.Query(ctx, q, symbol, from)
	if err != nil {
		return domain.BarsColumnar{}, domain.Meta{}, err
	}
	bars, err := scanBars(rows)
	if err != nil {
		return domain.BarsColumnar{}, domain.Meta{}, err
	}
	meta := domain.Meta{Freshness: domain.FreshClosed, Source: "db", Missing: []string{}}
	if n := len(bars); n > 0 {
		meta.AsOf = bars[n-1].T
	}
	return buildColumnar(symbol, tf, bars), meta, nil
}

func scanBars(rows pgx.Rows) ([]barRow, error) {
	defer rows.Close()
	var out []barRow
	for rows.Next() {
		var b barRow
		if err := rows.Scan(&b.T, &b.O, &b.H, &b.L, &b.C, &b.V); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// Pool exposes the connection pool to the per-workstream store files
// (market.go, analysis.go) that add methods on *Postgres.
func (p *Postgres) Pool() *pgxpool.Pool { return p.pool }
