-- +goose Up
-- A 'verdict' rule with target 'WATCHLIST' covers every symbol its owner follows.
GRANT SELECT (owner_id, symbol) ON app.watchlist_items TO hm_alerter;

-- +goose Down
DELETE FROM app.alert_rules WHERE kind = 'verdict' AND target = 'WATCHLIST';
REVOKE SELECT (owner_id, symbol) ON app.watchlist_items FROM hm_alerter;
