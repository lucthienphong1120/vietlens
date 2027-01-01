-- +goose Up
-- Trang Tổng tài sản (docs/11 §2): what the owner holds outside app.trades, reference prices for
-- funds and gold, and one point per month.
CREATE TABLE app.assets (
    owner_id    TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    id          TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('fund', 'gold', 'silver', 'cash', 'saving', 'other', 'debt')),
    name        TEXT NOT NULL,
    quantity    NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
    price_code  TEXT CHECK (price_code IS NULL OR kind IN ('fund', 'gold')),
    unit_price  NUMERIC(18, 2) CHECK (unit_price > 0),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, id),
    -- Priced either from app.asset_prices or by hand, never both.
    CHECK ((price_code IS NULL) <> (unit_price IS NULL))
);

CREATE TABLE app.asset_prices (
    kind        TEXT NOT NULL CHECK (kind IN ('fund', 'gold')),
    code        TEXT NOT NULL,
    name        TEXT NOT NULL,
    price       NUMERIC(18, 2) NOT NULL CHECK (price > 0), -- đồng per fund unit, per chỉ of gold
    price_date  DATE NOT NULL,
    fetched_at  TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (kind, code)
);

CREATE TABLE app.net_worth_months (
    owner_id    TEXT NOT NULL REFERENCES app.users (id) ON DELETE CASCADE,
    month       DATE NOT NULL CHECK (month = date_trunc('month', month)),
    total       BIGINT NOT NULL,
    lines       JSONB NOT NULL,
    taken_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, month)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON app.assets, app.asset_prices, app.net_worth_months TO hm_web;

-- +goose Down
REVOKE SELECT, INSERT, UPDATE, DELETE ON app.assets, app.asset_prices, app.net_worth_months FROM hm_web;
DROP TABLE app.net_worth_months;
DROP TABLE app.asset_prices;
DROP TABLE app.assets;
