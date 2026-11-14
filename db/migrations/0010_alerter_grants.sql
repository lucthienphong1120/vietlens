-- +goose Up
-- The alerter inserts deliveries with RETURNING id and updates them by id; both need SELECT.
GRANT SELECT ON app.alert_deliveries TO hm_alerter;

-- +goose Down
REVOKE SELECT ON app.alert_deliveries FROM hm_alerter;
