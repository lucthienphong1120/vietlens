-- +goose Up
-- MVP app tables that a backend worker must query (docs/12 Q3, docs/13 §3.2).
-- watchlist, trades, journal, settings, screens, comparisons stay in app.workspaces.data.
-- Writers: hm_web (CRUD from the UI), hm_alerter (go cmd/alerter: fired state + deliveries),
-- hm_web also runs the agents worker (rule engine is TypeScript, docs/13 §2 D3).

CREATE TABLE app.alert_rules (
    id          TEXT PRIMARY KEY,
    owner_id    TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('above', 'below', 'vol', 'score', 'phase', 'news')),
    target      TEXT NOT NULL,                 -- symbol, or sector slug for kind = 'phase'
    value       NUMERIC,                       -- price (thousand đồng), ×volume, score, …
    note        TEXT NOT NULL DEFAULT '',
    channels    TEXT[] NOT NULL,
    enabled     BOOLEAN NOT NULL DEFAULT TRUE,
    once        BOOLEAN NOT NULL DEFAULT TRUE,
    fired       BOOLEAN NOT NULL DEFAULT FALSE,
    fired_at    TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX alert_rules_target ON app.alert_rules (target) WHERE enabled AND NOT fired;
CREATE INDEX alert_rules_owner ON app.alert_rules (owner_id);

CREATE TABLE app.alert_deliveries (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    rule_id     TEXT REFERENCES app.alert_rules (id) ON DELETE SET NULL,
    owner_id    TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    ts          TIMESTAMPTZ NOT NULL DEFAULT now(),
    channel     TEXT NOT NULL,
    status      TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,
    error       TEXT,
    read_at     TIMESTAMPTZ
);
CREATE INDEX alert_deliveries_owner_ts ON app.alert_deliveries (owner_id, ts DESC);

-- Linked channels (email is implicit). Tokens never leave the server.
CREATE TABLE app.notify_channels (
    owner_id    TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    channel     TEXT NOT NULL CHECK (channel IN ('email', 'telegram', 'push', 'zalo', 'webhook')),
    target      TEXT NOT NULL,                 -- chat id, endpoint, URL
    secret      TEXT,
    verified    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, channel)
);

CREATE TABLE app.notify_prefs (
    owner_id     TEXT PRIMARY KEY REFERENCES app.users (id) ON DELETE CASCADE,
    quiet_from   TEXT,                         -- 'HH:MM' Asia/Ho_Chi_Minh
    quiet_to     TEXT,
    routes       JSONB NOT NULL DEFAULT '{}',  -- event type → [channel]
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE app.agents (
    id           TEXT PRIMARY KEY,
    owner_id     TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    template     TEXT NOT NULL CHECK (template IN ('fin', 'peer', 'news', 'thesis', 'flow', 'brief')),
    name         TEXT NOT NULL,
    config       JSONB NOT NULL DEFAULT '{}',  -- symbols, channels, …
    schedule     TEXT NOT NULL,                -- 'weekdays@08:15' | 'on:financials' | 'on:news' | 'daily@15:30'
    enabled      BOOLEAN NOT NULL DEFAULT TRUE,
    next_run_at  TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX agents_due ON app.agents (next_run_at) WHERE enabled;

CREATE TABLE app.agent_runs (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    agent_id     TEXT NOT NULL REFERENCES app.agents (id) ON DELETE CASCADE,
    owner_id     TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at  TIMESTAMPTZ,
    status       TEXT NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
    result       JSONB,                        -- AiResponse-shaped parts
    error        TEXT
);
CREATE INDEX agent_runs_agent ON app.agent_runs (agent_id, started_at DESC);

-- Server-side quotas (Free: 5 non-VN30 stocks/day, 10 AI questions/day, …).
-- owner_key = user id, or 'anon:<hash>' for guests.
CREATE TABLE app.usage_counters (
    owner_key  TEXT NOT NULL,
    metric     TEXT NOT NULL,
    d          DATE NOT NULL,
    n          INTEGER NOT NULL DEFAULT 0,
    items      TEXT[] NOT NULL DEFAULT '{}',   -- e.g. symbols already opened today
    PRIMARY KEY (owner_key, metric, d)
);

-- Roles ----------------------------------------------------------------------
-- +goose StatementBegin
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hm_alerter') THEN
        CREATE ROLE hm_alerter NOLOGIN;
    END IF;
END
$$;
-- +goose StatementEnd

GRANT SELECT, INSERT, UPDATE, DELETE ON
    app.alert_rules, app.alert_deliveries, app.notify_channels, app.notify_prefs,
    app.agents, app.agent_runs, app.usage_counters
    TO hm_web;
-- Web reads market data directly only for the agents worker and quotas; everything
-- user-facing still goes through the Gateway (ADR 0001).
GRANT USAGE ON SCHEMA mkt TO hm_web;
GRANT SELECT ON ALL TABLES IN SCHEMA mkt TO hm_web;

GRANT USAGE ON SCHEMA app TO hm_alerter;
GRANT SELECT ON app.alert_rules, app.notify_channels, app.notify_prefs TO hm_alerter;
GRANT SELECT (id, email, name) ON app.users TO hm_alerter;
GRANT UPDATE (fired, fired_at, updated_at) ON app.alert_rules TO hm_alerter;
GRANT INSERT, UPDATE ON app.alert_deliveries TO hm_alerter;
GRANT USAGE ON SCHEMA mkt TO hm_alerter;
GRANT SELECT ON ALL TABLES IN SCHEMA mkt TO hm_alerter;

-- +goose Down
DROP TABLE IF EXISTS app.usage_counters, app.agent_runs, app.agents, app.notify_prefs,
    app.notify_channels, app.alert_deliveries, app.alert_rules;
