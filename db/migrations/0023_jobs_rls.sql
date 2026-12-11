-- +goose Up
-- app.jobs is user data. The gateway may only see the owner it set for this
-- transaction; the analytics worker may claim any row.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE app.jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS jobs_gateway_owner ON app.jobs;
CREATE POLICY jobs_gateway_owner ON app.jobs FOR ALL TO hm_gateway
    USING (owner_id = current_setting('hm.owner_id', true))
    WITH CHECK (owner_id = current_setting('hm.owner_id', true));

DROP POLICY IF EXISTS jobs_analytics_all ON app.jobs;
CREATE POLICY jobs_analytics_all ON app.jobs FOR ALL TO hm_analytics
    USING (true)
    WITH CHECK (true);

CREATE INDEX IF NOT EXISTS jobs_owner_created ON app.jobs (owner_id, created_at DESC);

-- +goose Down
DROP INDEX IF EXISTS app.jobs_owner_created;
DROP POLICY IF EXISTS jobs_analytics_all ON app.jobs;
DROP POLICY IF EXISTS jobs_gateway_owner ON app.jobs;
ALTER TABLE app.jobs DISABLE ROW LEVEL SECURITY;
