-- +goose Up
-- Web auth and workspace tables (Better Auth, mapped to snake_case in apps/web/src/server/auth.server.ts).
-- Hand-written: Better Auth's runtime schema check fails fast if this drifts from the mapping.
-- Ids are Better Auth's default text ids. role/banned/ban_* and sessions.impersonated_by belong to
-- its admin plugin; they are nullable or defaulted so inserts that omit them still work.

CREATE TABLE app.users (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    email           TEXT NOT NULL UNIQUE,
    email_verified  BOOLEAN NOT NULL DEFAULT FALSE,
    image           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    role            TEXT,
    banned          BOOLEAN DEFAULT FALSE,
    ban_reason      TEXT,
    ban_expires     TIMESTAMPTZ
);

CREATE TABLE app.sessions (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    token           TEXT NOT NULL UNIQUE,
    expires_at      TIMESTAMPTZ NOT NULL,
    ip_address      TEXT,
    user_agent      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    impersonated_by TEXT
);
CREATE INDEX sessions_user_id ON app.sessions (user_id);

CREATE TABLE app.accounts (
    id                       TEXT PRIMARY KEY,
    user_id                  TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    account_id               TEXT NOT NULL,
    provider_id              TEXT NOT NULL,
    access_token             TEXT,
    refresh_token            TEXT,
    id_token                 TEXT,
    access_token_expires_at  TIMESTAMPTZ,
    refresh_token_expires_at TIMESTAMPTZ,
    scope                    TEXT,
    password                 TEXT,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX accounts_user_id ON app.accounts (user_id);

CREATE TABLE app.verifications (
    id          TEXT PRIMARY KEY,
    identifier  TEXT NOT NULL,
    value       TEXT NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX verifications_identifier ON app.verifications (identifier);

CREATE TABLE app.jwks (
    id           TEXT PRIMARY KEY,
    public_key   TEXT NOT NULL,
    private_key  TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ,
    alg          TEXT,
    crv          TEXT
);

CREATE TABLE app.workspaces (
    owner_id    TEXT PRIMARY KEY REFERENCES app.users (id) ON DELETE CASCADE,
    revision    INTEGER NOT NULL DEFAULT 0,
    data        JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- subscriptions.owner_id now points at app.users (text ids); the table is empty and unread.
ALTER TABLE app.subscriptions ALTER COLUMN owner_id TYPE TEXT USING owner_id::text;
ALTER TABLE app.subscriptions
    ADD CONSTRAINT subscriptions_owner_fk FOREIGN KEY (owner_id) REFERENCES app.users (id) ON DELETE CASCADE;

-- Web's own role. NOLOGIN here; db/seed/dev.sql sets the dev password. No access to mkt yet.
-- +goose StatementBegin
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hm_web') THEN
        CREATE ROLE hm_web NOLOGIN;
    END IF;
END
$$;
-- +goose StatementEnd

GRANT USAGE ON SCHEMA app TO hm_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON
    app.users, app.sessions, app.accounts, app.verifications, app.jwks, app.workspaces
    TO hm_web;
GRANT SELECT ON app.subscriptions TO hm_web;

-- +goose Down
-- hm_web is cluster-wide and may still own grants in other databases, so the role stays.
REVOKE ALL ON app.subscriptions FROM hm_web;
ALTER TABLE app.subscriptions DROP CONSTRAINT subscriptions_owner_fk;
ALTER TABLE app.subscriptions ALTER COLUMN owner_id TYPE BIGINT USING owner_id::bigint;
DROP TABLE app.workspaces, app.jwks, app.verifications, app.accounts, app.sessions, app.users;
REVOKE USAGE ON SCHEMA app FROM hm_web;
