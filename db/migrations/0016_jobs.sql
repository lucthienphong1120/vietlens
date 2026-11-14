-- +goose Up
-- Job queue for user-requested work (docs/10 §17.5): the Gateway enqueues, hm-analytics claims and runs.
-- At most one active (queued or running) job per owner. Nobody is granted DELETE; a job goes only when its
-- owner is deleted (ON DELETE CASCADE).

CREATE TABLE IF NOT EXISTS app.jobs (
    id           BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id     TEXT        NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    kind         TEXT        NOT NULL CHECK (kind IN ('custom_backtest')),
    params       JSONB       NOT NULL,
    status       TEXT        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ok', 'failed')),
    attempts     SMALLINT    NOT NULL DEFAULT 0,
    max_attempts SMALLINT    NOT NULL DEFAULT 2,
    lease_until  TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at   TIMESTAMPTZ,
    finished_at  TIMESTAMPTZ,
    result       JSONB,
    error        TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS jobs_one_active_per_owner ON app.jobs (owner_id) WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS jobs_claim ON app.jobs (created_at) WHERE status IN ('queued', 'running');
-- the polled "latest job of this owner" read (newest id first)
CREATE INDEX IF NOT EXISTS jobs_owner_recent ON app.jobs (owner_id, id DESC);

GRANT USAGE ON SCHEMA app TO hm_analytics;
GRANT USAGE ON SCHEMA app TO hm_gateway;
GRANT SELECT, INSERT, UPDATE ON app.jobs TO hm_analytics;
-- the Gateway may set only what a user chooses; status, result, max_attempts... keep their defaults
REVOKE INSERT ON app.jobs FROM hm_gateway;
GRANT SELECT ON app.jobs TO hm_gateway;
GRANT INSERT (owner_id, kind, params) ON app.jobs TO hm_gateway;

-- +goose StatementBegin
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'jobs_max_attempts_range' AND conrelid = 'app.jobs'::regclass) THEN
        ALTER TABLE app.jobs ADD CONSTRAINT jobs_max_attempts_range CHECK (max_attempts BETWEEN 1 AND 5);
    END IF;
END
$$;
-- +goose StatementEnd

COMMENT ON COLUMN app.jobs.id IS 'surrogate key of the job';
COMMENT ON COLUMN app.jobs.owner_id IS 'app.users id of the user who requested the job';
COMMENT ON COLUMN app.jobs.kind IS 'custom_backtest';
COMMENT ON COLUMN app.jobs.params IS 'JSON: whitelisted parameters of the job, validated before enqueue';
COMMENT ON COLUMN app.jobs.status IS 'queued | running | ok | failed';
COMMENT ON COLUMN app.jobs.attempts IS 'count, how many times a worker started the job';
COMMENT ON COLUMN app.jobs.max_attempts IS 'count, attempts after which the job fails for good';
COMMENT ON COLUMN app.jobs.lease_until IS 'a running job whose lease has passed may be claimed again; NULL = no lease';
COMMENT ON COLUMN app.jobs.created_at IS 'when the job was enqueued';
COMMENT ON COLUMN app.jobs.started_at IS 'when a worker last started the job; NULL = never';
COMMENT ON COLUMN app.jobs.finished_at IS 'when the job reached ok or failed; NULL while active';
COMMENT ON COLUMN app.jobs.result IS 'JSON: result of the job when status is ok; NULL otherwise';
COMMENT ON COLUMN app.jobs.error IS 'error text when status is failed; NULL otherwise';

-- +goose Down
DROP TABLE IF EXISTS app.jobs;
