package store

// T8 (RED) — Postgres.EnqueueJob and LatestJob over a temp database. With GATEWAY_DATABASE_URL set the store
// connects as hm_gateway, so the column grant INSERT (owner_id, kind, params) and RETURNING are exercised.
//
// API pinned by these tests:
//
//	type JobStore interface {
//	    EnqueueJob(ctx, owner string, params json.RawMessage) (domain.Job, error)
//	    LatestJob(ctx, owner string) (*domain.Job, error)   // nil, nil when the owner has no job
//	}
//	var ErrJobActive, ErrUnknownOwner error   // SQLSTATE 23505 / 23503 mapped through *pgconn.PgError
//	domain.Job{ID int64; Kind, Status string; Params json.RawMessage; Attempts int; CreatedAt time.Time;
//	    StartedAt, FinishedAt *time.Time; Result json.RawMessage; Error *string}
//
// LatestJob: newest by id for that owner only; result.report is cut to 16384 characters, result.rows untouched.

import (
	"encoding/json"
	"errors"
	"testing"
)

const jobUsers = `
INSERT INTO app.users (id, name, email) VALUES
  ('u_1', 'One', 'one@example.com'), ('u_2', 'Two', 'two@example.com'), ('u_3', 'Three', 'three@example.com'),
  ('u_4', 'Four', 'four@example.com'), ('u_5', 'Five', 'five@example.com');
`

func TestEnqueueJobOneActivePerOwner(t *testing.T) {
	pg, ctx := openStoreDB(t, jobUsers)
	var _ JobStore = pg

	params := json.RawMessage(`{"nav": 1000000000, "grid_top_k": [10, 20]}`)
	job, err := pg.EnqueueJob(ctx, "u_1", params)
	if err != nil {
		t.Fatal(err)
	}
	if job.ID <= 0 || job.Kind != "custom_backtest" || job.Status != "queued" || job.Attempts != 0 {
		t.Errorf("job = %+v, want a queued custom_backtest with attempts 0", job)
	}
	if job.CreatedAt.IsZero() || job.StartedAt != nil || job.FinishedAt != nil || job.Error != nil {
		t.Errorf("job times/error = %+v", job)
	}
	sameJSON(t, "params", job.Params, string(params))
	if len(job.Result) != 0 && string(job.Result) != "null" {
		t.Errorf("result = %s, want empty for a queued job", job.Result)
	}

	// the same owner may not queue a second active job
	if _, err := pg.EnqueueJob(ctx, "u_1", json.RawMessage(`{}`)); !errors.Is(err, ErrJobActive) {
		t.Errorf("second enqueue err = %v, want ErrJobActive", err)
	}
	// another owner is unaffected
	if j, err := pg.EnqueueJob(ctx, "u_2", json.RawMessage(`{}`)); err != nil || j.ID == job.ID {
		t.Errorf("u_2: job=%+v err=%v", j, err)
	}
	// an owner that is not in app.users
	if _, err := pg.EnqueueJob(ctx, "u_nobody", json.RawMessage(`{}`)); !errors.Is(err, ErrUnknownOwner) {
		t.Errorf("unknown owner err = %v, want ErrUnknownOwner", err)
	}
	if errors.Is(ErrJobActive, ErrUnknownOwner) {
		t.Error("the two sentinels must be distinct")
	}

	// what was stored is what LatestJob returns
	got, err := pg.LatestJob(ctx, "u_1")
	if err != nil || got == nil || got.ID != job.ID || got.Status != "queued" {
		t.Errorf("latest = %+v err=%v", got, err)
	}
}

// latestSeed: ids follow insertion order.
//
//	u_1  id1 ok (short report)          id2 ok (20 KiB report + rows)   <- newest of u_1
//	u_2  id3 queued (newer than any u_1 job)
//	u_4  id4 ok, report "short"
//	u_5  id5 failed with an error text
const latestSeed = jobUsers + `
INSERT INTO app.jobs (owner_id, kind, params, status, attempts, started_at, finished_at, result, error) VALUES
  ('u_1', 'custom_backtest', '{"nav": 1}', 'ok', 1, now(), now(), '{"report": "old", "rows": []}', NULL),
  ('u_1', 'custom_backtest', '{"nav": 2}', 'ok', 1, now(), now(),
     jsonb_build_object('report', repeat('x', 20480), 'rows', jsonb_build_array(1, 2, 3)), NULL),
  ('u_2', 'custom_backtest', '{"nav": 3}', 'queued', 0, NULL, NULL, NULL, NULL),
  ('u_4', 'custom_backtest', '{"nav": 4}', 'ok', 1, now(), now(), '{"report": "short", "rows": [[1, 2]]}', NULL),
  ('u_5', 'custom_backtest', '{"nav": 5}', 'failed', 2, now(), now(), NULL, 'grid too big');
`

func TestEnqueueJobDailyQuota(t *testing.T) {
	pg, ctx := openStoreDB(t, jobUsers+`
INSERT INTO app.jobs (owner_id, kind, params, status, finished_at)
SELECT 'u_1', 'custom_backtest', '{}'::jsonb, 'ok', now()
FROM generate_series(1, 20);
`)
	if _, err := pg.EnqueueJob(ctx, "u_1", json.RawMessage(`{}`)); !errors.Is(err, ErrJobQuota) {
		t.Fatalf("enqueue at the daily quota = %v, want ErrJobQuota", err)
	}
	if _, err := pg.EnqueueJob(ctx, "u_2", json.RawMessage(`{}`)); err != nil {
		t.Fatalf("another owner must still enqueue: %v", err)
	}
}

func TestLatestJobOwnerScopedAndCapped(t *testing.T) {
	pg, ctx := openStoreDB(t, latestSeed)

	j1, err := pg.LatestJob(ctx, "u_1")
	if err != nil || j1 == nil {
		t.Fatalf("u_1: job=%v err=%v", j1, err)
	}
	sameJSON(t, "u_1 params", j1.Params, `{"nav": 2}`)
	if j1.Status != "ok" || j1.FinishedAt == nil || j1.StartedAt == nil || j1.Attempts != 1 {
		t.Errorf("u_1 job = %+v", j1)
	}
	var res struct {
		Report string `json:"report"`
		Rows   []int  `json:"rows"`
	}
	if err := json.Unmarshal(j1.Result, &res); err != nil {
		t.Fatalf("result %q: %v", j1.Result, err)
	}
	if len(res.Report) != 16384 {
		t.Errorf("report length = %d, want 16384 (capped from 20480)", len(res.Report))
	}
	if len(res.Rows) != 3 {
		t.Errorf("rows = %v, want untouched [1 2 3]", res.Rows)
	}

	// u_2's newer job (id 3) is never returned to u_1, and vice versa
	j2, err := pg.LatestJob(ctx, "u_2")
	if err != nil || j2 == nil || j2.Status != "queued" {
		t.Fatalf("u_2: job=%+v err=%v", j2, err)
	}
	if j2.ID == j1.ID {
		t.Error("u_1 and u_2 got the same job")
	}
	if len(j2.Result) != 0 && string(j2.Result) != "null" {
		t.Errorf("queued result = %s, want empty", j2.Result)
	}

	// a short report is untouched
	j4, _ := pg.LatestJob(ctx, "u_4")
	if j4 == nil {
		t.Fatal("u_4: nil job")
	}
	sameJSON(t, "u_4 result", j4.Result, `{"report": "short", "rows": [[1, 2]]}`)

	// failed job carries its error
	j5, _ := pg.LatestJob(ctx, "u_5")
	if j5 == nil || j5.Status != "failed" || j5.Error == nil || *j5.Error != "grid too big" {
		t.Errorf("u_5 = %+v", j5)
	}

	// none
	if none, err := pg.LatestJob(ctx, "u_3"); err != nil || none != nil {
		t.Errorf("u_3: job=%v err=%v, want nil, nil", none, err)
	}
	if none, err := pg.LatestJob(ctx, "u_nobody"); err != nil || none != nil {
		t.Errorf("unknown owner: job=%v err=%v, want nil, nil", none, err)
	}
}
