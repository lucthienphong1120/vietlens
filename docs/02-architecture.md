# 02 · System Architecture — VietLens

> **Cập nhật 07/11/2026:** vì UI TanStack Start đã có sẵn (`apps/web/`, trước đây `horsemoon/`, gồm auth, workspace và server functions), vai trò BFF được chia đôi:
> **TanStack Start = BFF-Edge public** (session, entitlements, billing, workspace, SSR) và **Go = Data Gateway nội bộ** (market data đã shape theo tier, cache, breaker, WS hub phía sau reverse proxy).
> Ở các mục dưới đây, chỗ nào ghi "Go BFF / auth trong Go" thì hiểu theo phân chia này. Chi tiết xem [06-upgrade-plan.md](06-upgrade-plan.md) §2.

> Đây là bản điều chỉnh từ `Trading System Architecture Visual.html`. Thay đổi chính được ghi ở §1.

## 0. Hiện trạng (cập nhật 08/11/2026)

Khung monorepo §3 đã dựng, chạy được và đã commit. **UI web đã port xong toàn bộ dashboard**; trang `/dashboard/co-phieu/:mã` đã đọc nến và kế hoạch từ Gateway khi `HM_MARKET_SOURCE=gateway` (lát cắt đầu tiên, 8 mã), các trang khác vẫn chạy trên snapshot. Chi tiết web: [11-web-as-built.md](11-web-as-built.md). Các quyết định kiến trúc còn mở: [12-architecture-exploration.md](12-architecture-exploration.md).

| Phần | Đường dẫn | Đã có | Kiểm chứng |
|---|---|---|---|
| Workspace | `package.json`, `pnpm-workspace.yaml` (`apps/*`, `packages/*`), `go.work`, `pyproject.toml` (uv workspace `services/py/*`), `Taskfile.yml` | Script gốc `dev/build/test/typecheck`; `task gen` sinh type TS; Go và Pydantic chưa sinh; thêm `db:migrate/seed/reset`, `ingest:slice` | `pnpm install --frozen-lockfile` |
| Web (BFF-Edge) | `apps/web` | 19 màn dashboard + landing + auth; `MarketSource` với `snapshotSource` và `gatewayClient` (server-only); tài khoản + workspace thật trên SQLite; tier đọc ở server từ cookie demo, chưa có subscription; Hỏi AI/Agents dùng engine kịch bản | `pnpm test` (48 test), `pnpm test:e2e` (23 test), `pnpm verify` |
| Data Gateway | `services/gateway` (Go; pgx cho Postgres) | `cmd/api` (`/healthz`, `/internal/v1/overview`, `/internal/v1/stock/{symbol}`; các route còn lại trả 501), `cmd/ingest-rt`, `cmd/alerter` (khung, tắt êm khi SIGTERM); `internal/{domain,auth,entitlement,cache,resilience,aggregator,provider/{dnse,ssi,vci,kbs},bff,store}`; `store/postgres.go` (pgx, khi có `DATABASE_URL`), `/internal/v1/stock/{symbol}/bars`; migration ở `db/migrations/0001_init.sql` (schema `mkt` + `app`) | `go vet ./... && go test ./...` |
| Python | `services/py/{common,ingest,analytics}` | Model pydantic + enum; registry job ingest + lịch cron; FastAPI analytics (`/healthz`) + stub các mô-đun §7; **RRG phase có vùng trễ ±0,5** đã viết thật, có test | `py_compile` (chưa cài uv/pydantic/pytest trên máy dev) |
| Contracts | `packages/contracts` | 12 JSON Schema canonical (`meta`, `locked`, `labels`, `stock-row`, `stock-view`, `sector-wave`, `news-item`, `market-regime`, `quote`, `ohlcv-bar`, `bars-columnar`, `symbol`), `bff.openapi.yaml`, `entitlements.yaml` (giá VND theo spec) | `pnpm contracts:check`: kiểm `$ref`, nhãn khớp Go/Python, fixture web là contract test đầu tiên |
| Infra | `infra/docker-compose.yml`, `infra/.env.example` | Timescale pg16, Redis 7, NATS JetStream, MinIO, Mailpit, có healthcheck | `docker compose config -q` (chưa `up`) |

**Quy ước đã chốt khi dựng base:**
- Token nội bộ TanStack → Gateway: header `X-HM-Token`, HS256, claims `iss=hm-web`, `aud=hm-gateway`, `sub`, `tier`, `exp`; secret `HM_INTERNAL_SECRET` (≥ 32 byte), lệch đồng hồ ±30 giây.
- Shaping theo gói làm ở Gateway (`entitlement.Shape`): Free nhận `plan: {locked:true}` và không có `points` của nhà phân tích. Cache key gồm tier (`v1:stock:{SYM}:{tier}`).
- Cổng mặc định: web `3000`, gateway `8081` (`HM_GATEWAY_ADDR`), analytics `8090`.
- Codegen TS từ `packages/contracts` đã nối (`gen/ts/gateway.ts`, ADR 0003). Go và Python **chưa**: types Go ở `internal/domain`, Python ở `horsemoon_common/models.py`, web (phần ngoài Gateway) ở `apps/web/src/lib/market/types.ts`, Go ở `internal/domain`, Python ở `horsemoon_common/models.py`, được giữ đồng bộ bằng `contracts:check`.

**Chênh lệch giữa thiết kế đích và code** (đầy đủ ở `11` §10):
- Loader web gọi `market.*` trực tiếp nên chạy cả ở client; snapshot nằm trong bundle. Khi nối Gateway phải bọc bằng server function (`12` Q1).
- `MarketSource` (web) và `bff.openapi.yaml` chưa cùng tập endpoint.
- Workspace là một JSON blob mỗi user, nhưng đã chứa `alerts`, `notify`, `agents`: dữ liệu mà alerter/notifier/scheduler ở §4 cần truy vấn (`12` Q3).
- Bảng người dùng ở §6 (`users`, `sessions`, `alert_rules`…) hiện nằm trong SQLite của web với schema khác (`11` §7.1).

**Việc tiếp theo:** ingest EOD toàn thị trường, analytics v1, `desk`/`overview`/`sectors` từ Gateway, Q3/Q4 (`06` §5 S3–S4). ADR 0001–0004 đã chấp nhận 08/11/2026.

## 1. Thay đổi so với bản kiến trúc gốc

| Bản gốc | Đề xuất | Lý do |
|---|---|---|
| Go **Matching Engine & Portfolio Manager** (khớp lệnh, margin) | Go **Signal & Alert Engine** + **Paper Trading** | VietLens không phải CTCK: khớp lệnh thật cần giấy phép. Giá trị cốt lõi là *phát hiện tín hiệu và thông báo nhanh* |
| Flow 3: Order Placement & Matching | Flow 3: **Signal → Alert → Notify** | Như trên |
| Frontend gọi thẳng Python FastAPI để lấy chart | Frontend chỉ gọi **Go BFF**. Python là dịch vụ nội bộ | Một cửa duy nhất: auth, entitlement, cache, rate-limit đặt ở một chỗ |
| Go WS Hub đọc thẳng DNSE/SSI | Go **Data Aggregation Gateway** (ACL + Adapter + Circuit Breaker) đứng trước mọi nguồn realtime/on-demand | Tách hệ thống khỏi biến động API của nguồn free |
| PostgreSQL + Timescale | Giữ nguyên + **Object storage (raw zone)** lưu payload gốc | Khi nguồn đổi schema thì sửa adapter rồi *replay* dữ liệu thô, không phải cào lại |

## 2. Sơ đồ tổng thể

```
                         ┌────────────────────────── EXTERNAL PROVIDERS ──────────────────────────┐
                         │ DNSE V2 (WS realtime)  SSI FastConnect V3 (WS/REST)  VCI/KBS (REST)*    │
                         │ CafeF/Vietstock RSS/HTML  HOSE/HNX CBTT  SBV/GSO  [data vendor sau này] │
                         └───────────┬───────────────────────────────┬─────────────────────────────┘
                     realtime / on-demand                       batch / EOD / crawl
                                     │                               │
        ┌────────────────────────────▼──────────┐   ┌───────────────▼──────────────────────────┐
        │  GO · DATA AGGREGATION GATEWAY         │   │  PYTHON · INGESTION WORKERS (arq/Celery) │
        │  ┌─────────┐ ┌──────────┐ ┌─────────┐  │   │  EOD ETL · financials · corp actions     │
        │  │Adapters │→│ ACL/Norm │→│Validator│  │   │  news crawler · NLP sentiment · macro    │
        │  └─────────┘ └──────────┘ └─────────┘  │   │  (cùng Canonical Contract + ACL)         │
        │  RateLimiter · CircuitBreaker · Hedge  │   └───────┬──────────────────────────────────┘
        └──────┬───────────────┬─────────────────┘           │
               │ ticks         │ canonical events            │ upsert canonical rows
               ▼               ▼                             ▼
        ┌─────────────┐  ┌──────────────────┐     ┌────────────────────────────────────┐
        │ REDIS       │  │ NATS JetStream   │     │ POSTGRES 16 + TimescaleDB           │
        │ L3 cache    │◄─┤ (event bus)      │────►│ ohlcv · quotes · financials · scores│
        │ pub/sub     │  │ ticks.* signals.*│     │ users · subs · watchlists · journal │
        └──────┬──────┘  └───┬──────────┬───┘     └──────────┬─────────────────────────┘
               │             │          │                    │        ┌──────────────────┐
               │      ┌──────▼─────┐ ┌──▼──────────────┐     │        │ MinIO/S3 raw zone│
               │      │ GO SIGNAL &│ │ PY ANALYTICS    │◄────┘        │ payload gốc theo │
               │      │ ALERT ENG. │ │ FastAPI (nội bộ)│              │ nguồn/ngày       │
               │      │ rule eval, │ │ indicators,     │              └──────────────────┘
               │      │ dedupe,    │ │ scoring 6 vai,  │
               │      │ notify     │ │ RRG, regime,    │
               │      └─────┬──────┘ │ backtest        │
               │            │        └────────┬────────┘
        ┌──────▼────────────▼─────────────────▼───────────┐
        │  GO · DATA GATEWAY API + WS HUB  (nội bộ, cmd/api)      │
        │  token nội bộ · shape theo tier · cache · singleflight  │
        └──────────────────────┬──────────────────────────┘
                               │ REST/JSON (server fn → /internal/v1) · WS qua /ws
        ┌──────────────────────▼──────────────────────────┐        ┌──────────────────────────┐
        │  TANSTACK START (apps/web) · SSR · TanStack Query│◄──CDN──┤ Cloudflare: cache public │
        │  Landing · SEO pages · Dashboard                 │        │ EOD/SEO pages, WAF       │
        └──────────────────────────────────────────────────┘        └──────────────────────────┘
                 Notify: Email (SES/Resend) · Telegram Bot · Zalo OA · Web Push
```

`*` VCI/KBS là API web không chính thức; hiện runtime VietLens dùng client VCI tự viết và chưa thấy adapter KBS. Vnstock/`vnstock-oapi` không nằm trong runtime: đó là phần mềm kết nối có license riêng, không phải data host và không cấp quyền dữ liệu của nguồn. Các kết luận cũ về PyPI quarantine/supply-chain chưa được xác minh bằng nguồn gốc hiện hành; TCBS hiện có tài liệu iFlash và là ứng viên spike, chưa tích hợp. Chi tiết ở [`08-api-providers.md`](08-api-providers.md) và [`16-provider-selection.md`](16-provider-selection.md).

> ⚖ **Ràng buộc dữ liệu:** DNSE yêu cầu chấp thuận bằng văn bản và các thủ tục liên quan trước khi phân phối dữ liệu, kể cả dữ liệu đã xử lý. Điều khoản SSI đã rà soát nói rõ về FastConnect API Trading; scope key market-data-only cần xác nhận riêng. Trước khi public, cần quyền bằng văn bản cho đúng nguồn và use case hoặc datafeed có quyền downstream phù hợp (xem `04-data-sources.md` §1).

## 3. Monorepo

```
horsemoon/
├── apps/
│   └── web/                     # TanStack Start (@horsemoon/web), trước đây là thư mục horsemoon/
├── services/
│   ├── gateway/                 # Go module: github.com/horsemoon/gateway
│   │   ├── cmd/
│   │   │   ├── api/             # BFF HTTP + WS hub
│   │   │   ├── ingest-rt/       # realtime connectors (DNSE V2 WS / SSI V3 WS) → NATS/Redis
│   │   │   └── alerter/         # Signal & Alert engine
│   │   ├── internal/
│   │   │   ├── domain/          # canonical models (sinh từ contracts)
│   │   │   ├── provider/        # adapters: dnse/, ssi/, vci/, kbs/ (ACL nằm ở đây)
│   │   │   ├── aggregator/      # fan-out, fallback chain, merge
│   │   │   ├── resilience/      # breaker, ratelimit, hedge, bulkhead
│   │   │   ├── cache/           # L2 otter + L3 redis + SWR + singleflight
│   │   │   ├── bff/             # handlers theo màn hình, entitlement shaping
│   │   │   ├── auth/ billing/ entitlement/
│   │   │   └── store/           # sqlc + pgx
│   │   └── migrations/          # goose/atlas: nguồn sự thật duy nhất của schema
│   └── py/                      # uv workspace
│       ├── ingest/              # ETL EOD/BCTC (SSI, KBS, VCI), crawler tin, macro
│       ├── analytics/           # FastAPI nội bộ: indicators, scoring, RRG, regime, backtest
│       └── common/              # canonical pydantic models (sinh từ contracts), ACL utils
├── packages/
│   ├── contracts/               # ⭐ JSON Schema / OpenAPI 3.1: canonical models + BFF API
│   │   ├── canonical/*.schema.json
│   │   ├── bff.openapi.yaml
│   │   └── entitlements.yaml
│   ├── api-client/              # (chưa có) TS client sinh từ bff.openapi.yaml (orval/openapi-ts)
│   └── ui/                      # (chưa có, tuỳ chọn) design tokens & components dùng chung
├── infra/
│   ├── docker-compose.yml       # postgres+timescale, redis, nats, minio, mailpit
│   ├── k8s/ hoặc fly/           # (chưa có) deploy
│   └── grafana/                 # (chưa có) dashboards: provider health, cache hit, ingest SLA
├── docs/
├── Taskfile.yml                 # task dev / gen / test / lint chạy chéo 3 ngôn ngữ
├── pnpm-workspace.yaml  go.work  pyproject.toml (uv workspace)
```

**Codegen từ contracts (quan trọng nhất cho monorepo đa ngôn ngữ):**
- `task gen` → Go types (oapi-codegen / go-jsonschema), Pydantic v2 (datamodel-code-generator), TS (openapi-typescript).
- CI fail nếu contract đổi mà code sinh ra chưa được commit.
- Schema DB đặt duy nhất ở `services/gateway/migrations`. Python chỉ đọc/ghi qua SQLAlchemy Core mapping từ schema đó (không dùng Alembic riêng để tránh 2 nguồn sự thật).

## 4. Phân chia trách nhiệm dịch vụ

| Service | Ngôn ngữ | Trách nhiệm | Không làm |
|---|---|---|---|
| `apps/web` | TS | SSR, routing, UI; **BFF-Edge**: session, entitlement (quyết định tier), billing, workspace; gọi Gateway qua server function | Không gọi nguồn ngoài, không đọc bảng thị trường trực tiếp |
| `gateway/api` | Go | Data Gateway nội bộ: market data shape theo tier, cache L2/L3, WS fan-out tới browser | Không tính chỉ báo nặng, không quản lý session |
| `gateway/ingest-rt` | Go | Kết nối realtime DNSE V2 WS / SSI V3 WS (HMAC auth, xoay kết nối 8 giờ, ping/pong), ACL, chuẩn hóa tick → NATS + Redis, nến 1m | Không phục vụ HTTP cho user |
| `gateway/alerter` | Go | Nghe `ticks.*` + `signals.*`, đánh giá rule của user, dedupe, gửi thông báo | |
| `py/ingest` | Python | ETL đêm (EOD, BCTC, sự kiện quyền, cổ đông, khối ngoại), crawl tin, macro | Không phục vụ user |
| `py/analytics` | Python | Chỉ báo, 6 điểm chuyên viên, Early Score, RRG ngành, Market Regime, backtest; ghi kết quả vào bảng `scores_*` | Không public ra internet |
| Trợ lý AI (F-35, F-36) | Chưa chốt | Hỏi AI: engine trả `AiResponse` (hiện chạy trong web, kịch bản). Agents: scheduler + worker chạy theo lịch/sự kiện, ghi `agent_runs`, gửi qua outbox | Chưa chốt có gọi LLM theo yêu cầu hay không (`12` Q7, Q8) |

**Nguyên tắc:** kết quả phân tích được **tính trước (precompute) và lưu DB**. BFF chỉ đọc. Python FastAPI chỉ được gọi đồng bộ cho tác vụ theo yêu cầu (backtest tùy tham số, screener phức tạp), có timeout và queue riêng.

## 5. Ba luồng dữ liệu chính

### Flow 1 · Realtime Market Data
`DNSE V2 WebSocket` (`wss://ws-openapi.dnse.com.vn/v1/stream`, msgpack) → `ingest-rt` (Adapter → ACL → Validator) → publish `ticks.{symbol}` (NATS) + `HSET quote:{symbol}` (Redis) → `api` WS Hub subscribe theo room → broadcast tới browser (đã lọc theo entitlement: Free nhận stream trễ 15 phút hoặc không có).
- Gộp nến 1m trong `ingest-rt` (in-memory, flush mỗi phút vào Timescale `ohlcv_1m`).
- Coalescing: mỗi symbol gửi tối đa 4 msg/s tới browser (gộp nhiều tick thành snapshot mới nhất).

### Flow 2 · Historical & Analytics (EOD)
Cron 15:30 và 02:00 → `py/ingest` gọi nguồn REST (SSI V3, KBS, VCI) → ghi raw vào MinIO → ACL → upsert `ohlcv_daily`, `financials`, `corporate_actions`… → emit `ingest.completed` → `py/analytics` tính indicators/scores/RRG/regime → ghi `scores_daily`, `sector_waves`, `market_regime` → emit `analytics.published` → `api` xóa cache (tag-based) → Frontend nhận dữ liệu mới.

### Flow 3 · Signal → Alert → Notify
Intraday: `alerter` subscribe `ticks.*`, giữ state nhẹ cho từng symbol (pivot, SL, vol TB20 nạp từ `scores_daily` lúc 08:30) → điều kiện thỏa mãn → `signals.{type}` → match rule user (index theo symbol) → dedupe (Redis `SET NX` với TTL theo ngày) → outbox table → notifier gửi Telegram/Email/Push → ghi `alert_deliveries`.

## 6. Data model (rút gọn)

```sql
-- Danh mục tham chiếu
symbols(symbol PK, name, exchange, icb_l1, icb_l2, icb_l3, listed_at, status, is_vn30, free_float)
sectors(code PK, level, name_vi, parent)

-- Time-series (Timescale hypertable)
ohlcv_daily(symbol, d, o,h,l,c, v, value, adj_factor, source, PRIMARY KEY(symbol,d))
ohlcv_1m(symbol, ts, o,h,l,c, v)                       -- giữ 90 ngày, nén sau 7 ngày
quotes_snapshot(symbol PK, ts, last, ref, ceil, floor, bid[3], ask[3], total_v, foreign_buy, foreign_sell)
flows_daily(symbol, d, foreign_net_v, foreign_net_val, prop_net_val, PRIMARY KEY(symbol,d))
corporate_actions(id, symbol, ex_date, type, ratio, cash, source)   -- dùng để điều chỉnh giá

-- Cơ bản
financial_statements(symbol, period, statement, item_code, value, source)  -- dạng dài (long), dễ đổi nguồn
ratios_quarterly(symbol, period, pe, pb, roe, roa, eps, eps_yoy, rev_yoy, debt_equity)

-- Kết quả phân tích (precomputed)
indicators_daily(symbol, d, ma20, ma50, ma200, rsi14, macd, macd_sig, atr14, vol_ratio20, rs_rating, base_depth, pivot)
scores_daily(symbol, d, tech, fund, flow, macro, news, risk, convergence, early_score, verdict, stage, plan JSONB, rationale JSONB)
sector_waves(sector_code, d, rs_ratio, rs_momentum, phase, score)
market_regime(d, state, exposure_pct, distribution_days, breadth, rationale JSONB)
signals(id, symbol, ts, type, payload JSONB)

-- Tin tức & vĩ mô
news(id, source, url UNIQUE, title, published_at, body_text, sentiment, impact, hash)
news_symbols(news_id, symbol, relevance)
macro_series(series_code, d, value, source)

-- Người dùng & thương mại (hiện ở SQLite của web: users, sessions, workspaces, login_attempts. Sở hữu schema: 12 Q2)
users, sessions, oauth_accounts
plans(code, price_month, price_year), subscriptions(user_id, plan_code, status, period_start, period_end)
payments(id, user_id, provider, amount, status, provider_ref, raw JSONB)   -- idempotent theo provider_ref
watchlists, watchlist_items, journals, portfolios, trades, paper_accounts
alert_rules(id, user_id, symbol, kind, params JSONB, channels[], active)
alert_deliveries(id, rule_id, signal_id, channel, status, sent_at)
notify_channels(user_id, channel, external_id, verified_at), notify_prefs(user_id, event, channels[], quiet_hours)
agents(id, owner_id, tpl, name, goal, tickers[], schedule, channels[], active), agent_runs(id, agent_id, ts, trigger, ms, status, output)
outbox(id, topic, payload, created_at, published_at)                        -- transactional outbox

-- Vận hành
ingestion_runs(id, job, source, started_at, finished_at, rows, status, error)
provider_health(provider, endpoint, ts, state, p95_ms, error_rate)
data_quality_issues(id, d, symbol, check, detail)
```

## 7. Cấu phần phân tích (Python analytics)

> Nhãn chuẩn, ngưỡng và công thức v1 của từng mô-đun: [10-analytics-methodology.md](10-analytics-methodology.md).

| Mô-đun | Đầu vào | Đầu ra | Ghi chú phương pháp |
|---|---|---|---|
| Indicators | `ohlcv_daily` (đã điều chỉnh) | `indicators_daily` | Vector hóa bằng polars, tính cho cả 1.600 mã trong < 30s |
| Sóng ngành (RRG) | Chỉ số ngành tự dựng (vốn hóa free-float) / VNINDEX | `sector_waves` | RS-Ratio & RS-Momentum quanh mốc 100: **Khởi sóng** (RS<100, Mom>100), **Sóng mạnh** (cả hai >100), **Cuối sóng** (RS>100, Mom<100), **Ngoài sóng** (cả hai <100). Khớp với dữ liệu snapshot hiện tại |
| Base & Pivot | OHLCV | `pivot`, `base_depth`, `stage` | Phát hiện nền (độ sâu, độ dài, siết biên độ), pivot = đỉnh nền; stage 7 mức: *Khởi sóng sớm / Sát điểm mua / Vừa breakout / Đã chạy xa / Đi ngang / Suy yếu / Xu hướng giảm*. Công thức ở `10-analytics-methodology.md` |
| 6 chuyên viên | indicators, ratios, flows, sector_waves, news sentiment, ATR/beta | điểm 0–100 + `rationale` (danh sách câu có tham số) | Rule-based, có version (`model_version`) để backtest và giải thích |
| Convergence & Verdict | 6 điểm + trọng số | convergence, verdict | Trọng số mặc định + preset của user (tính on-the-fly ở BFF từ 6 điểm) |
| Early Score | pivot distance, vol ratio, RS, sector phase, regime | 0–100 | Dùng cho Radar |
| Trade plan | pivot, ATR, SL rule, regime exposure | vùng mua, SL, TP1/2, R:R, tỷ trọng | Tỷ trọng = rủi ro mỗi lệnh / khoảng SL, giới hạn bởi regime |
| Market Regime | VNINDEX, breadth, distribution days | state, exposure_pct | |
| News NLP | tiêu đề + nội dung | sentiment, impact, symbol tagging | Khởi đầu bằng từ điển + rule; sau đó có thể dùng LLM batch (Claude Haiku) để gắn nhãn, lưu kết quả, không gọi LLM khi user request |
| Backtest | signals lịch sử | win-rate, avg R, MDD | Chạy đêm cho thống kê public; Max được chạy theo tham số riêng (queue) |

## 8. Lựa chọn công nghệ

| Lớp | Chọn | Thay thế |
|---|---|---|
| Frontend | TanStack Start, React 19, Tailwind v4, Zod 4. Biểu đồ là **SVG tự viết** (`components/charts/`, kể cả `CandleChart`), không dùng thư viện chart. **TanStack Query** cho dữ liệu (cache L0, refetch, mutation; đã chốt ở `12` Q6, chưa cài) | lightweight-charts nếu cần intraday mượt cho Max |
| Go | Go 1.25+, chi/echo, pgx v5 + sqlc, otter (L2 cache), go-redis v9, nats.go, `sony/gobreaker/v2`, `x/time/rate`, `x/sync/singleflight` + `errgroup`, coder/websocket | |
| Python | 3.12, uv, polars, pandas, httpx, arq hoặc Celery, FastAPI, pydantic v2, tenacity, aiolimiter, selectolax/bs4, feedparser | Prefect/Dagster nếu pipeline phức tạp |
| Data | PostgreSQL 16 + TimescaleDB, Redis 7 (hoặc Valkey), NATS JetStream, MinIO/R2 | Kafka (khi > 100k msg/s) |
| Infra | Docker Compose (dev), Fly.io/Hetzner + k3s (prod), Cloudflare (CDN/WAF/R2) | AWS |
| Obs | OpenTelemetry, Prometheus, Grafana, Loki, Sentry | |
| Thanh toán | PayOS / SePay (VietQR, webhook đối soát), VNPay, MoMo | |
| Notify | Resend/SES, Telegram Bot API, Zalo OA, Web Push (VAPID) | |

## 9. Bảo mật

- Python services và DB chỉ nằm trong private network. Chỉ `api` (và CDN) public.
- Session: cookie HttpOnly + SameSite=Lax, lưu `sessions` ở Postgres, cache ở Redis. Có thể tận dụng logic bcrypt + revoke từ bản prototype.
- Rate-limit theo user + IP ở BFF (Redis GCRA). Chặn cào dữ liệu: hạn mức request/ngày theo gói, phát hiện các truy cập liên tiếp toàn bộ mã.
- Webhook thanh toán: xác minh chữ ký, xử lý idempotent theo `provider_ref`, ghi audit log.
- Secrets: SOPS/Doppler. API Key/Secret của DNSE và apiKey/apiSecret của SSI thuộc tài khoản công ty, đặt ở secret store và xoay vòng định kỳ. Key SSI hết hạn sau 1 năm và bị tạm ngưng nếu 90 ngày không dùng.
- Egress: realtime và ingest chạy trên node có **IP egress cố định**, vì SSI V2 bắt whitelist IP, DNSE có thể yêu cầu IP riêng, và VCI chặn IP cloud. Không chạy các job này trên serverless/Workers.
- Thư viện có lỗ hổng: job `audit` trong `.github/workflows/ci.yml`, tách khỏi test.
  - Chặn: `pnpm audit --prod` từ mức high; OSV-Scanner (`pnpm-lock.yaml`, `uv.lock`, module Go) khi CVSS ≥ 7.0 **và** đã có bản vá, hoặc phiên bản bị ghi nhận là mã độc (`MAL-*`) (`.github/scripts/osv-gate.mjs`); `govulncheck` khi code Go gọi tới hàm có lỗi. Còn lại chỉ in cảnh báo.
  - Sửa: nâng bản nhỏ nhất cùng major. Lỗi trong thư viện chuẩn Go thì nâng dòng `toolchain` ở cả `go.work` và `services/gateway/go.mod`.
  - Bỏ qua có lý do: `osv-scanner.toml` cạnh lockfile (`[[IgnoredVulns]]` với `id`, `ignoreUntil`, `reason`) và `auditConfig.ignoreGhsas` trong `pnpm-workspace.yaml`.
- Đồng hồ: server phải đồng bộ NTP, vì DNSE ký request với header `Date` chỉ được lệch ±1 phút.
