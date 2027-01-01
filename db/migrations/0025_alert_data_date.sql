-- +goose Up
-- The market session a rule last fired on: a repeating rule must not fire twice on the same
-- session's numbers (weekend, holiday, late pipeline). NULL = fired before this migration.
ALTER TABLE app.alert_rules ADD COLUMN fired_data_date DATE;
GRANT UPDATE (fired_data_date) ON app.alert_rules TO hm_alerter;

-- +goose Down
ALTER TABLE app.alert_rules DROP COLUMN fired_data_date;
