-- +goose Up
-- Telegram linking: cmd/alerter long-polls the bot, verifies the one-time code the web app
-- stored in notify_channels.secret, saves the chat id and clears the code; /stop deletes the row.
GRANT UPDATE (target, secret, verified) ON app.notify_channels TO hm_alerter;
GRANT DELETE ON app.notify_channels TO hm_alerter;
CREATE INDEX IF NOT EXISTS notify_channels_telegram_secret
    ON app.notify_channels (secret) WHERE channel = 'telegram' AND NOT verified;

-- +goose Down
DROP INDEX IF EXISTS app.notify_channels_telegram_secret;
REVOKE DELETE ON app.notify_channels FROM hm_alerter;
REVOKE UPDATE (target, secret, verified) ON app.notify_channels FROM hm_alerter;
