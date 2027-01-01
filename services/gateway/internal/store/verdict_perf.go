package store

import (
	"context"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
)

// VerdictPerfStore serves the stored track record of the verdicts.
type VerdictPerfStore interface {
	// VerdictPerformance is the newest stored set; ErrNotFound when nothing has been computed yet.
	VerdictPerformance(ctx context.Context) (domain.VerdictPerformance, error)
}

var _ VerdictPerfStore = (*Postgres)(nil)

func (p *Postgres) VerdictPerformance(ctx context.Context) (domain.VerdictPerformance, error) {
	rows, err := p.pool.Query(ctx, `
SELECT history, computed_at, target_from, filled_to, scores_from, scores_to,
       verdict, trades, win_rate, mean_r, mean_sessions, enough
FROM mkt.verdict_performance
WHERE computed_at = (SELECT max(computed_at) FROM mkt.verdict_performance)
ORDER BY array_position(ARRAY['early', 'entry', 'pullback'], verdict)`)
	if err != nil {
		return domain.VerdictPerformance{}, err
	}
	defer rows.Close()
	var out domain.VerdictPerformance
	for rows.Next() {
		var v domain.VerdictOutcome
		var target, from, to time.Time
		var filled *time.Time
		if err := rows.Scan(&out.History, &out.ComputedAt, &target, &filled, &from, &to,
			&v.Verdict, &v.Trades, &v.WinRate, &v.MeanR, &v.MeanSessions, &v.Enough); err != nil {
			return domain.VerdictPerformance{}, err
		}
		out.TargetFrom, out.ScoresFrom, out.ScoresTo = target.Format(dateFmt), from.Format(dateFmt), to.Format(dateFmt)
		if filled != nil {
			f := filled.Format(dateFmt)
			out.FilledTo = &f
		}
		out.Rows = append(out.Rows, v)
	}
	if err := rows.Err(); err != nil {
		return domain.VerdictPerformance{}, err
	}
	if len(out.Rows) == 0 {
		return domain.VerdictPerformance{}, ErrNotFound
	}
	return out, nil
}
