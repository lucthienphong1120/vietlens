package store

import (
	"context"
	"errors"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/jackc/pgx/v5"
)

// methodVersion is the portfolio method the Gateway serves: keep equal to pf_runner.METHOD_VERSION
// (services/py/analytics/src/horsemoon_analytics/pf_runner.py).
const methodVersion = "2"

// frozenSQL is the newest ok method-2 row per (kind, use_regime), as pf_runner.frozen_books reads it:
// the run must be ok and rows older than the newest of their variant are superseded.
const frozenSQL = `
WITH frozen AS (
    SELECT DISTINCT ON (b.kind, COALESCE((b.config ->> 'use_regime')::boolean, false))
           b.id, b.created_at, b.kind, COALESCE((b.config ->> 'use_regime')::boolean, false) AS use_regime,
           b.suitability_sessions, b.window_start, b.window_end, b.config, b.metrics
    FROM mkt.portfolio_backtests b
    JOIN mkt.ingestion_runs r ON r.id = b.run_id AND r.status = 'ok'
    WHERE b.config ->> 'method_version' = '` + methodVersion + `'
    ORDER BY b.kind, COALESCE((b.config ->> 'use_regime')::boolean, false), b.id DESC
)`

// BacktestStore serves the frozen portfolio backtests, their NAV and the paper book (docs/10 §16-17).
type BacktestStore interface {
	// Backtests is the frozen rows (at most one per kind x use_regime).
	Backtests(ctx context.Context) ([]domain.Backtest, domain.Meta, error)
	// BacktestNAV is the NAV of a frozen backtest; ErrNotFound for any other id.
	BacktestNAV(ctx context.Context, id int64) (domain.BacktestNav, domain.Meta, error)
	// PaperBooks is the paper book of each frozen walk-forward backtest, use_regime false first.
	PaperBooks(ctx context.Context) ([]domain.PaperBook, domain.Meta, error)
}

var _ BacktestStore = (*Postgres)(nil)

func (p *Postgres) Backtests(ctx context.Context) ([]domain.Backtest, domain.Meta, error) {
	rows, err := p.pool.Query(ctx, frozenSQL+`
SELECT id, kind, use_regime, suitability_sessions::int, window_start, window_end, metrics, config, created_at
FROM frozen ORDER BY id`)
	if err != nil {
		return nil, domain.Meta{}, err
	}
	defer rows.Close()
	out := []domain.Backtest{}
	var asOf time.Time
	for rows.Next() {
		var b domain.Backtest
		var ws, we time.Time
		var metrics, config []byte
		if err := rows.Scan(&b.ID, &b.Kind, &b.UseRegime, &b.SuitabilitySessions, &ws, &we, &metrics, &config, &b.CreatedAt); err != nil {
			return nil, domain.Meta{}, err
		}
		b.WindowStart, b.WindowEnd, b.Metrics, b.Config = ws.Format(dateFmt), we.Format(dateFmt), metrics, config
		out = append(out, b)
		if b.CreatedAt.After(asOf) {
			asOf = b.CreatedAt
		}
	}
	if err := rows.Err(); err != nil {
		return nil, domain.Meta{}, err
	}
	if len(out) == 0 {
		return out, dbMeta(asOf, "backtests"), nil
	}
	return out, dbMeta(asOf), nil
}

func (p *Postgres) BacktestNAV(ctx context.Context, id int64) (domain.BacktestNav, domain.Meta, error) {
	var found int64
	err := p.pool.QueryRow(ctx, frozenSQL+` SELECT id FROM frozen WHERE id = $1`, id).Scan(&found)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.BacktestNav{}, domain.Meta{}, ErrNotFound
	}
	if err != nil {
		return domain.BacktestNav{}, domain.Meta{}, err
	}
	rows, err := p.pool.Query(ctx, `
SELECT d, nav, bench_nav, ew_nav, gross, n_names::int FROM mkt.portfolio_backtest_nav WHERE backtest_id = $1 ORDER BY d`, id)
	if err != nil {
		return domain.BacktestNav{}, domain.Meta{}, err
	}
	defer rows.Close()
	out := domain.BacktestNav{BacktestID: id, D: []string{}, Nav: []float64{}, BenchNav: []*float64{},
		EwNav: []*float64{}, Gross: []*float64{}, NNames: []*int{}}
	var asOf time.Time
	for rows.Next() {
		var d time.Time
		var nav float64
		var bench, ew, gross *float64
		var n *int
		if err := rows.Scan(&d, &nav, &bench, &ew, &gross, &n); err != nil {
			return domain.BacktestNav{}, domain.Meta{}, err
		}
		out.D, out.Nav, out.BenchNav = append(out.D, d.Format(dateFmt)), append(out.Nav, nav), append(out.BenchNav, bench)
		out.EwNav, out.Gross, out.NNames = append(out.EwNav, ew), append(out.Gross, gross), append(out.NNames, n)
		asOf = d
	}
	if err := rows.Err(); err != nil {
		return domain.BacktestNav{}, domain.Meta{}, err
	}
	if len(out.D) == 0 {
		return out, dbMeta(asOf, "nav"), nil
	}
	return out, dbMeta(asOf), nil
}

func (p *Postgres) PaperBooks(ctx context.Context) ([]domain.PaperBook, domain.Meta, error) {
	rows, err := p.pool.Query(ctx, frozenSQL+`
SELECT f.id, f.use_regime, pb.d, pb.nav, pb.ew_nav, pb.bench_nav, pb.cash, pb.gross, pb.n_names::int,
       pb.holdings, pb.targets, pb.orders
FROM frozen f JOIN mkt.paper_book_daily pb ON pb.backtest_id = f.id
WHERE f.kind = 'walk_forward'
ORDER BY f.use_regime, pb.d`)
	if err != nil {
		return nil, domain.Meta{}, err
	}
	defer rows.Close()
	out := []domain.PaperBook{}
	var asOf time.Time
	for rows.Next() {
		var id int64
		var regime bool
		var d time.Time
		var nav float64
		var ew, bench, cash, gross *float64
		var n *int
		var holdings, targets, orders []byte
		if err := rows.Scan(&id, &regime, &d, &nav, &ew, &bench, &cash, &gross, &n, &holdings, &targets, &orders); err != nil {
			return nil, domain.Meta{}, err
		}
		if len(out) == 0 || out[len(out)-1].BacktestID != id {
			out = append(out, domain.PaperBook{BacktestID: id, UseRegime: regime, D: []string{}, Nav: []float64{},
				EwNav: []*float64{}, BenchNav: []*float64{}, Cash: []*float64{}, Gross: []*float64{}, NNames: []*int{}})
		}
		b := &out[len(out)-1]
		b.D, b.Nav, b.EwNav = append(b.D, d.Format(dateFmt)), append(b.Nav, nav), append(b.EwNav, ew)
		b.BenchNav, b.Cash, b.Gross, b.NNames = append(b.BenchNav, bench), append(b.Cash, cash), append(b.Gross, gross), append(b.NNames, n)
		if targets != nil {
			b.Latest = &domain.PaperLatest{D: d.Format(dateFmt), Holdings: holdings, Targets: targets, Orders: orders}
		}
		if d.After(asOf) {
			asOf = d
		}
	}
	if err := rows.Err(); err != nil {
		return nil, domain.Meta{}, err
	}
	if len(out) == 0 {
		return out, dbMeta(asOf, "paper_book"), nil
	}
	return out, dbMeta(asOf), nil
}
