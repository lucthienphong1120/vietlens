package store

import (
	"context"
	"errors"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/jackc/pgx/v5"
)

// FactorStore serves the factor library, one factor's IC series and the current ensemble (docs/10 §15-17).
// Implemented on *Postgres; bff reaches it through a type assertion on Store.
type FactorStore interface {
	// FactorLibrary is every factor, whatever its status, with its newest metric per horizon.
	FactorLibrary(ctx context.Context) ([]domain.Factor, domain.Meta, error)
	// FactorIC is the per-session IC at one horizon, ascending; ErrNotFound when the factor is unknown.
	FactorIC(ctx context.Context, name string, horizon int) (domain.FactorIC, domain.Meta, error)
	// Ensemble is the latest session's ensemble, the latest market info and the latest cycle.
	Ensemble(ctx context.Context) (domain.EnsembleView, domain.Meta, error)
}

var _ FactorStore = (*Postgres)(nil)

const dateFmt = "2006-01-02"

func dbMeta(asOf time.Time, missing ...string) domain.Meta {
	if missing == nil {
		missing = []string{}
	}
	return domain.Meta{Freshness: domain.FreshClosed, AsOf: asOf, Source: "db", Missing: missing}
}

func (p *Postgres) FactorLibrary(ctx context.Context) ([]domain.Factor, domain.Meta, error) {
	rows, err := p.pool.Query(ctx, `
SELECT f.name, f.expression, f.source, f.status,
       m.horizon::int, m.window_start, m.window_end, m.ic, m.rank_ic, m.icir, m.rank_icir, m.hit, m.coverage,
       m.turnover, m.n_days, m.direction::int, m.accepted, m.validated_at
FROM mkt.factors f
LEFT JOIN LATERAL (
    SELECT DISTINCT ON (horizon) * FROM mkt.factor_metrics WHERE factor = f.name
    ORDER BY horizon, validated_at DESC, window_end DESC
) m ON true
ORDER BY f.name, m.horizon`)
	if err != nil {
		return nil, domain.Meta{}, err
	}
	defer rows.Close()
	out := []domain.Factor{}
	var asOf time.Time
	for rows.Next() {
		var f domain.Factor
		var horizon, direction *int
		var ws, we, validated *time.Time
		var accepted *bool
		var m domain.FactorMetric
		if err := rows.Scan(&f.Name, &f.Expression, &f.Source, &f.Status,
			&horizon, &ws, &we, &m.IC, &m.RankIC, &m.ICIR, &m.RankICIR, &m.Hit, &m.Coverage,
			&m.Turnover, &m.NDays, &direction, &accepted, &validated); err != nil {
			return nil, domain.Meta{}, err
		}
		if n := len(out); n == 0 || out[n-1].Name != f.Name {
			f.Metrics = []domain.FactorMetric{}
			out = append(out, f)
		}
		if horizon == nil {
			continue
		}
		m.Horizon, m.Direction, m.Accepted = *horizon, *direction, *accepted
		m.WindowStart, m.WindowEnd, m.ValidatedAt = ws.Format(dateFmt), we.Format(dateFmt), *validated
		last := &out[len(out)-1]
		last.Metrics = append(last.Metrics, m)
		if m.ValidatedAt.After(asOf) {
			asOf = m.ValidatedAt
		}
	}
	if err := rows.Err(); err != nil {
		return nil, domain.Meta{}, err
	}
	if len(out) == 0 {
		return out, dbMeta(asOf, "factors"), nil
	}
	return out, dbMeta(asOf), nil
}

func (p *Postgres) FactorIC(ctx context.Context, name string, horizon int) (domain.FactorIC, domain.Meta, error) {
	var known bool
	if err := p.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM mkt.factors WHERE name = $1)`, name).Scan(&known); err != nil {
		return domain.FactorIC{}, domain.Meta{}, err
	}
	if !known {
		return domain.FactorIC{}, domain.Meta{}, ErrNotFound
	}
	rows, err := p.pool.Query(ctx, `SELECT d, ic, rank_ic FROM mkt.factor_ic_daily WHERE factor = $1 AND horizon = $2 ORDER BY d`, name, horizon)
	if err != nil {
		return domain.FactorIC{}, domain.Meta{}, err
	}
	defer rows.Close()
	out := domain.FactorIC{Name: name, Horizon: horizon, D: []string{}, IC: []*float64{}, RankIC: []*float64{}}
	var asOf time.Time
	for rows.Next() {
		var d time.Time
		var ic, rankIC *float64
		if err := rows.Scan(&d, &ic, &rankIC); err != nil {
			return domain.FactorIC{}, domain.Meta{}, err
		}
		out.D, out.IC, out.RankIC = append(out.D, d.Format(dateFmt)), append(out.IC, ic), append(out.RankIC, rankIC)
		asOf = d
	}
	if err := rows.Err(); err != nil {
		return domain.FactorIC{}, domain.Meta{}, err
	}
	if len(out.D) == 0 {
		return out, dbMeta(asOf, "ic"), nil
	}
	return out, dbMeta(asOf), nil
}

func (p *Postgres) Ensemble(ctx context.Context) (domain.EnsembleView, domain.Meta, error) {
	view := domain.EnsembleView{Members: []domain.EnsembleMember{}}
	var asOf time.Time
	missing := []string{}

	rows, err := p.pool.Query(ctx, `
SELECT d, horizon::int, factor, weight, direction::int, suitability, rank_icir
FROM mkt.factor_ensemble_daily WHERE d = (SELECT max(d) FROM mkt.factor_ensemble_daily)
ORDER BY horizon, weight DESC, factor`)
	if err != nil {
		return view, domain.Meta{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var d time.Time
		var m domain.EnsembleMember
		var w float32
		if err := rows.Scan(&d, &m.Horizon, &m.Factor, &w, &m.Direction, &m.Suitability, &m.RankICIR); err != nil {
			return view, domain.Meta{}, err
		}
		m.Weight = float64(w)
		view.Members = append(view.Members, m)
		ds := d.Format(dateFmt)
		view.D = &ds
		asOf = d
	}
	if err := rows.Err(); err != nil {
		return view, domain.Meta{}, err
	}
	if len(view.Members) == 0 {
		missing = append(missing, "ensemble")
	}

	var mk domain.MarketInfo
	var md time.Time
	err = p.pool.QueryRow(ctx, `
SELECT d, trend, volatility, correlation, breadth, regime_state, exposure_pct::int
FROM mkt.market_info_daily ORDER BY d DESC LIMIT 1`).
		Scan(&md, &mk.Trend, &mk.Volatility, &mk.Correlation, &mk.Breadth, &mk.RegimeState, &mk.ExposurePct)
	switch {
	case err == nil:
		mk.D = md.Format(dateFmt)
		view.Market = &mk
		if md.After(asOf) {
			asOf = md
		}
	case errors.Is(err, pgx.ErrNoRows):
		missing = append(missing, "market_info")
	default:
		return view, domain.Meta{}, err
	}

	var cy domain.CycleSummary
	var cd time.Time
	var choice, book, feedback []byte
	err = p.pool.QueryRow(ctx, `
SELECT d, status, regime_state, exposure_pct::int, choice, book, feedback, started_at, finished_at
FROM mkt.factor_cycles ORDER BY d DESC LIMIT 1`).
		Scan(&cd, &cy.Status, &cy.RegimeState, &cy.ExposurePct, &choice, &book, &feedback, &cy.StartedAt, &cy.FinishedAt)
	switch {
	case err == nil:
		cy.D, cy.Choice, cy.Book, cy.Feedback = cd.Format(dateFmt), choice, book, feedback
		view.Cycle = &cy
		if cd.After(asOf) {
			asOf = cd
		}
	case errors.Is(err, pgx.ErrNoRows):
		missing = append(missing, "cycle")
	default:
		return view, domain.Meta{}, err
	}
	return view, dbMeta(asOf, missing...), nil
}
