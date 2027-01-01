-- +goose Up
-- The total-assets page (0027) was removed: VietLens reports and analyses stocks, it does not
-- manage personal finances.
DROP TABLE app.net_worth_months;
DROP TABLE app.asset_prices;
DROP TABLE app.assets;

-- +goose Down
-- Nothing to restore: no code uses these tables. Their definition is in 0027.
SELECT 1;
