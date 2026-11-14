-- +goose Up
-- Ledger of every model call of the batch LLM layer (off by default). It is the audit log, the exact-prompt cache,
-- the daily token budget ledger and the source of the stability checks. The API key is never stored here.

CREATE TABLE IF NOT EXISTS mkt.llm_calls (
    id                 BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    role               TEXT        NOT NULL CHECK (role IN ('miner', 'screener', 'trader')),
    model              TEXT        NOT NULL,
    served_model       TEXT,
    prompt_hash        TEXT        NOT NULL,
    status             TEXT        NOT NULL CHECK (status IN ('ok', 'refused', 'invalid', 'error')),
    refusal            TEXT,
    input_tokens       INT         NOT NULL DEFAULT 0,
    output_tokens      INT         NOT NULL DEFAULT 0,
    cache_read_tokens  INT         NOT NULL DEFAULT 0,
    cache_write_tokens INT         NOT NULL DEFAULT 0,
    request            JSONB       NOT NULL,
    response           JSONB,
    outcome            JSONB,
    error              TEXT
);

CREATE INDEX IF NOT EXISTS llm_calls_prompt ON mkt.llm_calls (prompt_hash, id DESC);
CREATE INDEX IF NOT EXISTS llm_calls_role_day ON mkt.llm_calls (role, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.llm_calls TO hm_analytics;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA mkt TO hm_analytics;
GRANT SELECT ON mkt.llm_calls TO hm_gateway;

COMMENT ON COLUMN mkt.llm_calls.id IS 'surrogate key of the call';
COMMENT ON COLUMN mkt.llm_calls.created_at IS 'when the call was recorded';
COMMENT ON COLUMN mkt.llm_calls.role IS 'miner | screener | trader, the role whose daily budget is charged';
COMMENT ON COLUMN mkt.llm_calls.model IS 'model id requested';
COMMENT ON COLUMN mkt.llm_calls.served_model IS 'model id that answered (a fallback may differ); NULL = no reply';
COMMENT ON COLUMN mkt.llm_calls.prompt_hash IS 'sha256 hex of model, role, system, user, schema, max_tokens, effort';
COMMENT ON COLUMN mkt.llm_calls.status IS 'ok | refused | invalid | error';
COMMENT ON COLUMN mkt.llm_calls.refusal IS 'refusal category when status is refused; NULL otherwise';
COMMENT ON COLUMN mkt.llm_calls.input_tokens IS 'count, uncached input tokens billed';
COMMENT ON COLUMN mkt.llm_calls.output_tokens IS 'count, output tokens billed';
COMMENT ON COLUMN mkt.llm_calls.cache_read_tokens IS 'count, input tokens read from the SDK prompt cache';
COMMENT ON COLUMN mkt.llm_calls.cache_write_tokens IS 'count, input tokens written to the SDK prompt cache';
COMMENT ON COLUMN mkt.llm_calls.request IS 'JSON: system, user, schema, max_tokens, effort; never the API key';
COMMENT ON COLUMN mkt.llm_calls.response IS 'JSON: parsed reply when status is ok; NULL otherwise';
COMMENT ON COLUMN mkt.llm_calls.outcome IS 'JSON: what the caller did with the reply (verdict, coherence); NULL = not recorded';
COMMENT ON COLUMN mkt.llm_calls.error IS 'error text when status is error, or why a reply was refused as invalid; NULL otherwise';

-- +goose Down
DROP TABLE IF EXISTS mkt.llm_calls;
