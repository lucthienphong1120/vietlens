-- +goose Up
-- Alert kind 'verdict': the symbol's conclusion (mkt.scores_daily.verdict) changed. value is NULL.
ALTER TABLE app.alert_rules DROP CONSTRAINT alert_rules_kind_check;
ALTER TABLE app.alert_rules ADD CONSTRAINT alert_rules_kind_check
    CHECK (kind IN ('above', 'below', 'vol', 'score', 'phase', 'news', 'verdict'));

-- +goose Down
DELETE FROM app.alert_rules WHERE kind = 'verdict';
ALTER TABLE app.alert_rules DROP CONSTRAINT alert_rules_kind_check;
ALTER TABLE app.alert_rules ADD CONSTRAINT alert_rules_kind_check
    CHECK (kind IN ('above', 'below', 'vol', 'score', 'phase', 'news'));
