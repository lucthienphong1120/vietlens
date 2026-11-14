# services/gateway

Go **Data Gateway** (module `github.com/horsemoon/gateway`; dependencies: pgx, coder/websocket, go-redis). It is internal: only `apps/web` server functions call it, over the private network (docs/06-upgrade-plan.md §2). The design is in docs/03-data-gateway.md.

| Path | Role |
|---|---|
| `cmd/api` | HTTP server: `GET /healthz`, `/internal/v1/*`: stock and `stock/{symbol}/bars` (`bff.go`), market pages `overview`, `universe`, `sectors/waves`, `regime`, `macro`, `news`, `news/{slug}` (`routes_market.go`, Postgres store only); routes of other workstreams not implemented yet return 501; analysis pages `desk`, `radar`, `screener`, `search`, `quotes`, `compare` and the stock blocks (`routes_analysis.go`, WS-E); price board `board` and the browser WS hub `GET /ws` (`routes_realtime.go`, WS-C) |
| `cmd/ingest-rt` | DNSE LightSpeed V2 stream → `mkt.quotes_snapshot`, `index_snapshot`, `ohlcv_1m`, `provider_health` (role `hm_rt`) + Redis `quote:{SYM}` / `index:{CODE}` |
| `cmd/alerter` | Alert engine (role `hm_alerter`, `ALERTER_DATABASE_URL`): evaluates `app.alert_rules` on `mkt.*` every `HM_ALERTER_POLL` (15 s) and on Redis `quote:*`, writes `app.alert_deliveries` (in-app + email via `SMTP_URL`, Mailpit in dev; Telegram/Push/Zalo/Webhook `skipped`), respects `once` and quiet hours. `task dev:alerter` |
| `internal/domain` | Canonical types and label enums (doc 10 §1), `Envelope{data, meta}`, `Lockable[T]` |
| `internal/auth` | HS256 internal token (user + tier) signed with `HM_INTERNAL_SECRET`, plus the Better Auth user token (EdDSA, checked against `HM_AUTH_JWKS_URL`) required for signed-in callers, and the middleware |
| `internal/entitlement` | Tier to entitlements; `Shape` swaps locked fields for `{locked:true, upgrade}` (03 §5.3) |
| `internal/cache` | L2 TTL cache with stdlib singleflight (`GetOrLoad`) |
| `internal/resilience` | Circuit breaker (closed / open / half-open, backoff, fast-trip) |
| `internal/provider` | Capability ports + error taxonomy; `dnse/ ssi/ vci/ kbs/` stubs return `ErrNotImplemented` |
| `internal/aggregator` | Fallback chain across providers, one breaker per provider × endpoint |
| `internal/realtime` | Workstream C: DNSE protocol + REST, symbol plan, trading session, quote state, writer, WS pool (ingest-rt); WS hub and price board (gateway) |
| `internal/bff` | Screen handlers; responses cached per `{tier}`. `routes_analysis.go` (WS-E): desk, radar, screener, search, quotes, compare and the stock blocks; the scored universe and the symbol list are cached once and shaped per request |
| `internal/analysis` | Pure logic of the analysis pages: desk/radar filter, sort, 50-row pages and Free shaping, screener criteria, accent-insensitive search, fundamentals (TTM by period) and sector medians |
| `internal/store` | `Store` interface (stock, bars); `Memory` serves an embedded slice of the web snapshot for stock tests; `Postgres` (pgx) reads `mkt.*` when `DATABASE_URL` is set and also implements `MarketStore` (`market.go`: indices, regime, breadth, brief, sector waves, universe, news, macro). Integration test: `HM_TEST_ADMIN_URL=$DATABASE_URL go test ./internal/store -run TestMarket` (throw-away database); `analysis.go`: `AnalysisStore` (WS-E) |
| `../../db/migrations` | The only source of truth for the market schema (goose format, also runs with psql) |

## Run

```bash
cd services/gateway
go vet ./... && go test ./...

export HM_INTERNAL_SECRET=$(openssl rand -hex 32)   # same value in apps/web
go run ./cmd/api                                    # :8081, override with HM_GATEWAY_ADDR
TOKEN=$(go run ./cmd/api -mint pro:u_42)            # dev token, valid for 1 hour
curl -H "X-HM-Token: $TOKEN" localhost:8081/internal/v1/stock/SSI
```

With `DATABASE_URL` set (use the read-only role, `GATEWAY_DATABASE_URL` in `infra/.env.example`), `stock` and `bars` come from Postgres, and a symbol that has not been ingested returns 404. Without it the in-memory snapshot slice is served. `GET /internal/v1/stock/{symbol}/bars?tf=1D&from=YYYY-MM-DD` returns columnar bars cut by tier history (`ChartHistoryYears`); `tf=1H` is open to all tiers (last 2 years); `tf=1m` stays Max only, lower tiers get `{locked:true, upgrade}`.

```bash
DATABASE_URL=$GATEWAY_DATABASE_URL go run ./cmd/api
```

Free sees `plan: {"locked":true,"upgrade":"pro"}`, and analyst `points` are left out.

## Screener quick backtest

`GET /internal/v1/screener/backtest?c=key:value,...` replays the custom screener's criteria (same `c` syntax and the same Go predicates as `GET /internal/v1/screener`, via `analysis.Passes`) over the stored weekly history. It answers `{d, nav, benchNav, nNames, stats, benchStats, weeks, locked}`: one column entry per simulated week, NAV indexed to 100, stats as fractions (`total`, `cagr` or null, `maxDD`, `posWeeks`). An empty history gives empty columns and `meta.missing: ['screener_backtest']`; bad criteria give 400 `bad_criteria`.

Rules (a quick measurement, not a recommendation):

- **Rebalance dates**: the last scored session of each ISO week for the latest `model_version`, at most 60 weeks (about one year stored).
- **Fills**: the basket picked on `d` is bought at the close of the next VNINDEX session and held to the close after the next rebalance; back-adjusted closes; a name that stops trading keeps its last price until the next rebalance.
- **Point-in-time inputs**: scores at `d`; `pivot` from the last indicators row on or before `d`; `phase` and foreign net from the last sector wave on or before `d`; ratios from the latest period strictly before `d` that was already published (`published_at`, else quarter end + 45 days, +90 for Q4). Rows flagged `illiquid` at `d` are dropped. There is no survivorship filter, but names dropped by the data vendor earlier are missing.
- **Costs**: 0.2% fee plus 0.1% slippage per side on one-sided turnover (first buy and final sale included), equal weights, cash on an empty basket.
- **Cache**: history and results are cached 10 minutes (results keyed by the criteria and the tier's foreign-flow entitlement).
- **Limits**: no lot sizes, T+2 lock, price limits or ADV cap; CAGR is null under 26 weeks.

## Realtime (workstream C, docs/13 D1/D2)

```bash
set -a; . infra/.env; set +a                         # RT_DATABASE_URL, REDIS_URL, DNSE_API_KEY/SECRET
task dev:ingest-rt                                   # or: cd services/gateway && go run ./cmd/ingest-rt
DATABASE_URL=$GATEWAY_DATABASE_URL REDIS_URL=$REDIS_URL HM_GATEWAY_ADDR=:8091 go run ./cmd/api
TOKEN=$(go run ./cmd/api -mint max:)
curl -H "X-HM-Token: $TOKEN" 'localhost:8091/internal/v1/board?basket=vn30'   # or exchange=HNX, symbols=HPG,FPT
```

- **ingest-rt** bootstraps the last snapshot over REST at start (VN30 + 5 indices), then on trading days 08:45–15:15 (Asia/Ho_Chi_Minh, `mkt.trading_calendar`, else Mon–Fri) keeps up to `RT_MAX_CONNS` (10) DNSE connections of `RT_PER_CONN` (200) streams, 4 streams per stock (`tick`, `top_price`, `foreign`, `ohlc.1`) and 5 `market_index`. Symbols: VN30 first, then what viewers watch (`rt:demand`, written by the hub), up to capacity; the rest — and everything while no stream is authenticated for 30 s — is polled over REST (`RT_REST_RPS`, default 2). Outside hours streams close and the snapshot stays; newly watched symbols are filled once from REST. Status goes to Redis `rt:status` (TTL 30 s), health to `mkt.provider_health` each minute.
- **Hub** (`/ws`): browsers reach it through the web's same-origin proxy and send `{"op":"auth","token":…}` first (HS256, `aud: hm-ws`, 60 s, minted by `apps/web/src/lib/live`). Free gets status only (no push, 15-minute delay on the board); Pro gets quotes without the book; Max with the book (`price_board.depth`). Updates are coalesced to 4/s per symbol per client.
- **DNSE quirks found live (08/11/2026)**, each pinned by a test in `internal/realtime`: per-connection cap counts channel × symbol and is **200** (not the 100 in `auth_success`); REST nonce must be a 32-char hex; prices in thousand đồng; trade `totalVolumeTraded`/`matchQtty` and book `quantity` are in **10-share units**; trade/index `grossTradeAmount` in **billion** đồng; REST times are Vietnam-local strings; `market-index` needs `from`/`to` in the same VN date, `foreign-trading` ≤ 24 h; the `subscribed` echo names `.msgpack` even for `.json`; a trade can be older than the book it follows (per-kind ordering).
- Verified live on Mon 09/11/2026 (morning session): WS data frames t/q/mi/b decode (fixture `internal/realtime/testdata/ws_live_20261109.jsonl`); **WS book levels use `qtty`, not `quantity`** (REST and docs say `quantity`). Not yet observed: the 8-hour expiry/reconnect and `foreign` frames.

## Internal token

`X-HM-Token` is a compact JWT with header `{"alg":"HS256","typ":"JWT"}` and claims `{iss:"hm-web", aud:"hm-gateway", sub:<user or "">, tier:free|pro|max|team, iat, exp}`. The verifier accepts only that exact header, allows 30 seconds of clock skew, and fails closed on an unknown tier. If `X-HM-Tier` or `X-HM-User` is sent, it must match the claims.

Migrations: `task db:migrate` applies `db/migrations` (needs `task infra:up` first); `task db:reset` rebuilds them in dev.

Analysis routes (WS-E, docs/13 §3.1), with the same token:

```bash
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/desk?sort=early&page=2'
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/screener?c=trend:1,pivot:5,vol:1.3'
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/search?q=hoa%20phat'
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/quotes?symbols=HPG,FPT'
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/compare?symbols=HPG,HSG'
```

Screener routes (Hiệu suất, Tích lũy, Hồi & Điều chỉnh; docs/14), with the same token. Needs `DATABASE_URL` (table `mkt.screener_daily`, migration 0011); the load is cached for 5 s for all tiers. Free sees VN30 rows only (`scope` forced to `vn30`, other rows are only counted in `lockedRest`):

```bash
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/screeners/performance?period=w1&by=risk&scope=HOSE&minValue=20'
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/screeners/performance/rrg?period=d1&by=ret&scope=all'
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/screeners/accumulation?group=near&sort=vol&hideLocked=0'
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/screeners/bounce?sort=strength&sector=bank'
```

`GET /internal/v1/screeners/performance/rrg` takes the same query as `/performance` and returns `{items, asOf}`: the tickers on the board (top 20, board order, same Free VN30 rule) as `{symbol, phase, rs, mom, tail}` with `tail` = up to 12 weekly `[rs, mom]` points, newest first, read from `mkt.stock_waves` (migration 0019, written nightly by py/analytics). `asOf` is the newest wave date (`null` when the table is empty); tickers without waves, or whose newest wave is older than the latest, are left out. Waves are cached 5 min. A store without Postgres answers 501.

Common parameters: `scope` = `all|vn30|HOSE|HNX|UPCOM`, `sector` (the sectorId slug, e.g. `bank`, ≤ 60 chars), `minValue` (tỷ đồng GTGD TB20) = `1|5|20|50|200` (default 5), `hideLocked` = `0|1` (default 1). Per screen: performance `period` = `d1|w1|m1|m3|ytd`, `by` = `ret|risk`; accumulation `group` = `pass|near`, `sort` = `len|top|vol`; bounce `sort` = `dip|strength|support`. A value outside the list answers 400 `bad_query`. Rows also need price ≥ 5,000đ and ≥ 18/20 active sessions. Performance returns the top 20, accumulation up to 100, bounce the top 50 plus all map points.

Factor and backtest routes (`routes_factors.go`, `routes_jobs.go`), with the same token. Need `DATABASE_URL` (the factor research tables and `app.jobs`, migrations 0013-0016); a store without them answers 501. Reads: `factors`, `factors/{name}/ic?horizon=5|10|20`, `factors/ensemble`, `backtests`, `backtests/{id}/nav` (only the frozen method-2 rows, any other id is 404), `paper/book`. They need `Entitlements.Backtest != "none"`: Free (and anonymous) get 200 `{locked:true, upgrade:"pro"}` and the store is not called, and the gate runs before param checks. Params: 400 `bad_name`, `bad_horizon`, `bad_id`. Data is cached for 60 s for all tiers (the IC series is not cached). `performance/public` is open to every tier and returns headline metrics and paper NAV only (no expressions, picks, members or holdings), cached 5 min.

Backtest job (Max/Team, `Backtest == "custom"`): `POST jobs/backtest` takes the params object as the body (`{}` = defaults, at most 4 KiB, validated like `jobs.parse_params`) and the owner is always the signed-in user. Status: 202 queued job; 400 `bad_params`; 401 no user or unknown owner; 403 `upgrade_required`; 409 `job_active` (one active job per user); 413 `body_too_large`; 503 store error. `GET jobs/backtest/latest` returns the caller's newest job, 200 `{data:null}` when none, 200 Locked (`upgrade:"max"`) below Max, 401 without a user; never cached (`Cache-Control: no-store`).

```bash
curl -H "X-HM-Token: $TOKEN" 'localhost:8081/internal/v1/factors/mom_20/ic?horizon=10'
curl -H "X-HM-Token: $TOKEN" localhost:8081/internal/v1/performance/public
curl -X POST -H "X-HM-Token: $TOKEN" -H "X-HM-User-Token: $USER_TOKEN" -d '{"max_factors":8}' localhost:8081/internal/v1/jobs/backtest
```
