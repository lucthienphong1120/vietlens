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
// ErrJobQuota: the owner reached the daily custom-backtest quota.
var (
	ErrJobActive    = errors.New("store: owner already has an active job")
	ErrUnknownOwner = errors.New("store: unknown job owner")
	ErrJobQuota     = errors.New("store: daily job quota reached")
)

const maxJobsPerDay = 20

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
	var j domain.Job
	err := p.withJobOwner(ctx, owner, func(tx pgx.Tx) error {
		var today int
		if err := tx.QueryRow(ctx,
			`SELECT count(*) FROM app.jobs
			  WHERE owner_id = $1
			    AND (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
			      = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`,
			owner).Scan(&today); err != nil {
			return err
		}
		if today >= maxJobsPerDay {
			return ErrJobQuota
		}
		var err error
		j, err = scanJob(tx.QueryRow(ctx,
			`INSERT INTO app.jobs (owner_id, kind, params) VALUES ($1, 'custom_backtest', $2) RETURNING `+jobCols,
			owner, []byte(params)))
		return err
	})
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
	var j *domain.Job
	err := p.withJobOwner(ctx, owner, func(tx pgx.Tx) error {
		got, err := scanJob(tx.QueryRow(ctx,
			`SELECT `+jobCols+` FROM app.jobs WHERE owner_id = $1 ORDER BY id DESC LIMIT 1`, owner))
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		j = &got
		return nil
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return j, nil
}

func (p *Postgres) withJobOwner(ctx context.Context, owner string, fn func(pgx.Tx) error) error {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT set_config('hm.owner_id', $1, true)`, owner); err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
