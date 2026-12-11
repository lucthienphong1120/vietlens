-- +goose Up
-- Split app.workspaces.data into queryable tables. The blob stays only as a lazy
-- migration source; new writes store '{}' there and use these tables.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE app.workspaces ALTER COLUMN data SET DEFAULT '{}'::jsonb;

CREATE TABLE app.workspace_settings (
    owner_id    TEXT PRIMARY KEY REFERENCES app.workspaces (owner_id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    style       TEXT NOT NULL CHECK (style IN ('short', 'medium', 'long')),
    capital     NUMERIC NOT NULL DEFAULT 0,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE app.watchlist_items (
    owner_id    TEXT NOT NULL REFERENCES app.workspaces (owner_id) ON DELETE CASCADE,
    symbol      TEXT NOT NULL,
    target      NUMERIC,
    note        TEXT NOT NULL DEFAULT '',
    ord    INTEGER NOT NULL,
    PRIMARY KEY (owner_id, symbol)
);

CREATE TABLE app.trades (
    owner_id    TEXT NOT NULL REFERENCES app.workspaces (owner_id) ON DELETE CASCADE,
    id          TEXT NOT NULL,
    symbol      TEXT NOT NULL,
    side        TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
    quantity    BIGINT NOT NULL,
    price       NUMERIC NOT NULL,
    fees        NUMERIC NOT NULL DEFAULT 0,
    trade_date  DATE NOT NULL,
    note        TEXT NOT NULL DEFAULT '',
    ord         INTEGER NOT NULL,
    PRIMARY KEY (owner_id, id)
);

CREATE TABLE app.journal_notes (
    owner_id    TEXT NOT NULL REFERENCES app.workspaces (owner_id) ON DELETE CASCADE,
    id          TEXT NOT NULL,
    title       TEXT NOT NULL,
    symbol      TEXT,
    body        TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL CHECK (status IN ('Đang theo dõi', 'Đã vào lệnh', 'Đã đóng')),
    tags        JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at  TIMESTAMPTZ NOT NULL,
    invalid     TEXT NOT NULL DEFAULT '',
    entry       NUMERIC,
    stop        NUMERIC,
    target      NUMERIC,
    outcome     TEXT CHECK (outcome IN ('right', 'wrong', 'early')),
    result      NUMERIC,
    lesson      TEXT NOT NULL DEFAULT '',
    events      JSONB NOT NULL DEFAULT '[]'::jsonb,
    ord    INTEGER NOT NULL,
    PRIMARY KEY (owner_id, id)
);

CREATE TABLE app.saved_screens (
    owner_id    TEXT NOT NULL REFERENCES app.workspaces (owner_id) ON DELETE CASCADE,
    id          TEXT NOT NULL,
    name        TEXT NOT NULL,
    criteria    JSONB NOT NULL DEFAULT '{}'::jsonb,
    notify      BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL,
    ord    INTEGER NOT NULL,
    PRIMARY KEY (owner_id, id)
);

CREATE TABLE app.saved_comparisons (
    owner_id    TEXT NOT NULL REFERENCES app.workspaces (owner_id) ON DELETE CASCADE,
    id          TEXT NOT NULL,
    name        TEXT NOT NULL,
    symbols     JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL,
    ord    INTEGER NOT NULL,
    PRIMARY KEY (owner_id, id)
);

CREATE INDEX watchlist_items_owner_ord ON app.watchlist_items (owner_id, ord);
CREATE INDEX trades_owner_ord ON app.trades (owner_id, ord);
CREATE INDEX journal_notes_owner_ord ON app.journal_notes (owner_id, ord);
CREATE INDEX saved_screens_owner_ord ON app.saved_screens (owner_id, ord);
CREATE INDEX saved_comparisons_owner_ord ON app.saved_comparisons (owner_id, ord);

GRANT SELECT, INSERT, UPDATE, DELETE ON
    app.workspace_settings, app.watchlist_items, app.trades,
    app.journal_notes, app.saved_screens, app.saved_comparisons
    TO hm_web;

-- +goose Down
REVOKE ALL ON
    app.workspace_settings, app.watchlist_items, app.trades,
    app.journal_notes, app.saved_screens, app.saved_comparisons
    FROM hm_web;
DROP INDEX app.watchlist_items_owner_ord, app.trades_owner_ord,
    app.journal_notes_owner_ord, app.saved_screens_owner_ord,
    app.saved_comparisons_owner_ord;
DROP TABLE app.saved_comparisons, app.saved_screens, app.journal_notes,
    app.trades, app.watchlist_items, app.workspace_settings;
ALTER TABLE app.workspaces ALTER COLUMN data DROP DEFAULT;
