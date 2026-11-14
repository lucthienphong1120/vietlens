package store

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// ErrJobActive: the owner already has a queued or running job (unique index, SQLSTATE 23505).
// ErrUnknownOwner: the owner is not in app.users (foreign key, SQLSTATE 23503).
var (
	ErrJobActive    = errors.New("store: owner already has an active job")
	ErrUnknownOwner = errors.New("store: unknown job owner")
)

// JobStore enqueues user jobs and reads the owner's latest one. The Gateway has only column INSERT
// (owner_id, kind, params) on app.jobs.
type JobStore interface {
	EnqueueJob(ctx context.Context, owner string, params json.RawMessage) (domain.Job, error)
	// LatestJob is the owner's newest job by id, or nil, nil when there is none.
	LatestJob(ctx context.Context, owner string) (*domain.Job, error)
}

var _ JobStore = (*Postgres)(nil)

// jobCols reads a job with result.report cut to 16 KiB; result.rows stays as stored.
const jobCols = `id, kind, status, params, attempts::int, created_at, started_at, finished_at,
  CASE WHEN jsonb_typeof(result -> 'report') = 'string' AND length(result ->> 'report') > 16384
       THEN jsonb_set(result, '{report}', to_jsonb(left(result ->> 'report', 16384))) ELSE result END, error`

func scanJob(row pgx.Row) (domain.Job, error) {
	var j domain.Job
	var params, result []byte
	err := row.Scan(&j.ID, &j.Kind, &j.Status, &params, &j.Attempts, &j.CreatedAt, &j.StartedAt, &j.FinishedAt, &result, &j.Error)
	j.Params, j.Result = params, result
	return j, err
}

func (p *Postgres) EnqueueJob(ctx context.Context, owner string, params json.RawMessage) (domain.Job, error) {
	j, err := scanJob(p.pool.QueryRow(ctx,
		`INSERT INTO app.jobs (owner_id, kind, params) VALUES ($1, 'custom_backtest', $2) RETURNING `+jobCols,
		owner, []byte(params)))
	var pe *pgconn.PgError
	if errors.As(err, &pe) {
		switch pe.Code {
		case "23505":
			return domain.Job{}, ErrJobActive
		case "23503":
			return domain.Job{}, ErrUnknownOwner
		}
	}
	return j, err
}

func (p *Postgres) LatestJob(ctx context.Context, owner string) (*domain.Job, error) {
	j, err := scanJob(p.pool.QueryRow(ctx,
		`SELECT `+jobCols+` FROM app.jobs WHERE owner_id = $1 ORDER BY id DESC LIMIT 1`, owner))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &j, nil
}
