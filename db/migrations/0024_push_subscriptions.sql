-- +goose Up
-- Browser Web Push subscriptions; the web app stores them and the push worker sends.
CREATE TABLE app.push_subscriptions (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id    TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    endpoint    TEXT NOT NULL UNIQUE,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_owner ON app.push_subscriptions (owner_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON app.push_subscriptions TO hm_web;
GRANT SELECT ON app.push_subscriptions TO hm_alerter;

-- +goose Down
REVOKE SELECT ON app.push_subscriptions FROM hm_alerter;
REVOKE SELECT, INSERT, UPDATE, DELETE ON app.push_subscriptions FROM hm_web;
DROP TABLE app.push_subscriptions;
