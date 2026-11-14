-- +goose Up
-- Workstream C (docs/13-mvp-plan.md §4): last matched volume on the price board
-- ("KL" next to the matched price), in shares. Written by go ingest-rt (hm_rt).
ALTER TABLE mkt.quotes_snapshot
    ADD COLUMN IF NOT EXISTS last_v BIGINT NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE mkt.quotes_snapshot DROP COLUMN IF EXISTS last_v;
