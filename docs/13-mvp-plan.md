# 13 · Kế hoạch MVP: toàn bộ trang chạy trên dữ liệu thật

> Phiên bản: v1.0 · 08/11/2026 · Trạng thái: **đang thực hiện**.
> Mục tiêu: mọi chức năng đang có trên UI (`11` §2) và trong plan (`06` §4) chạy trên dữ liệu thật qua Python ingest/analytics → Postgres → Go Gateway → TanStack Start, có realtime giá. Không còn snapshot/mock/hard-code ở đường chạy thật; `snapshotSource` chỉ còn làm fixture cho test.
> Ngoài phạm vi: thanh toán/subscription (đang làm ở nhánh `claude/payments-pricing-3c86fb`), trang SEO `/ma`, `/nganh`, onboarding, Team.

## 1. Quyết định cho MVP

| # | Quyết định | Ghi chú |
|---|---|---|
| D1 | **Realtime = DNSE LightSpeed V2 WebSocket** (`DNSE_API_KEY/SECRET` trong `infra/.env`). Fallback: poll REST DNSE. Chỉ dùng nội bộ/dev cho tới khi có văn bản DNSE (`08` §1.5) | Q5 |
| D2 | Đường realtime tới browser: `ingest-rt` (Go) → Redis pub/sub → WS hub trong Gateway → web proxy `/ws` cùng origin, token ngắn hạn do web ký. Free không nhận đẩy realtime (trễ 15 phút theo `entitlements.yaml`) | Q5 |
| D3 | **Hỏi AI / Agents = engine quy tắc chạy phía server** (TypeScript, `features/ai/engine.ts` chuyển sang server, đọc dữ liệu thật qua Gateway). Không gọi LLM | Q7, Q8 |
| D4 | Workspace tách theo người tiêu thụ (`12` Q3): `alerts`, `notify`, `agents`, `agentRuns` sang bảng `app.*` (0004); watchlist/trades/journal/settings/screens/comparisons sang `app.workspace_*` (0022) | Q3 |
| D5 | `MarketContext` thay bằng endpoint riêng cho từng trang; trang cần toàn vũ trụ dùng `/internal/v1/universe` (hàng gọn, cache theo tier) | Q4 |
| D6 | Hạn mức gói đọc từ `entitlements.yaml`; bộ đếm (Free 5 mã/ngày, AI 10 câu/ngày) ở `app.usage_counters` | Q9 (một phần) |
| D7 | Nguồn EOD/BCTC/hồ sơ/tin: VCI clean-room (đã có) + DNSE REST. Vĩ mô: nguồn công khai (SBV, GSO, Vietcombank tỷ giá). Tin: summary + link nguồn, không đăng lại toàn văn | K7 |

## 2. Luồng dữ liệu

```
VCI/DNSE REST ──► py/ingest (hm_ingest) ──► mkt.symbols, ohlcv_daily (+ chỉ số), flows_daily,
                                            financial_statements, ratios_quarterly, company_profile,
                                            shareholders, corporate_actions, news(+symbols), macro_*
                  py/analytics (hm_analytics) ──► indicators_daily, scores_daily(+rationale), sector_waves,
                                            market_regime, market_breadth, market_brief, signals
DNSE WS ────────► go ingest-rt (hm_rt) ───► quotes_snapshot, index_snapshot, ohlcv_1m ──► Redis pub/sub
Go gateway (hm_gateway, SELECT mkt) ──► /internal/v1/* (shape theo tier) + /ws hub
apps/web (hm_web) ──► server fn → gateway; app.* (workspace, alerts, agents, quotas)
go alerter (hm_alerter) ──► đọc app.alert_rules + mkt.* → app.alert_deliveries + email (SMTP)
```

## 3. Data contract (đã chốt bằng migration)

- `db/migrations/0003_mkt_mvp.sql`: bảng/cột thị trường mới, role `hm_analytics`, `hm_rt`. **Shape JSONB `scores_daily.rationale`** ghi ngay trong file migration (lead, guidance, analysts, details). Chỉ số lưu trong `ohlcv_daily` với `symbol` = mã chỉ số, giá trị ×100.
- `db/migrations/0004_app_mvp.sql`: `app.alert_rules`, `alert_deliveries`, `notify_channels`, `notify_prefs`, `agents`, `agent_runs`, `usage_counters`, role `hm_alerter`; `hm_web` được SELECT `mkt`.
- Đổi schema thêm: tạo file migration mới theo số đã giữ chỗ ở §4, không sửa 0001–0004. Ghi thay đổi vào bảng §3.1.
- Biến DB theo role: `INGEST_DATABASE_URL`, `ANALYTICS_DATABASE_URL`, `RT_DATABASE_URL`, `GATEWAY_DATABASE_URL`, `WEB_DATABASE_URL`, `ALERTER_DATABASE_URL` (`infra/.env.example`).

### 3.1 Nhật ký thay đổi contract

| Ngày | Migration | Workstream | Thay đổi |
|---|---|---|---|
| 08/11 | 0003, 0004 | conductor | Khởi tạo |
| 08/11 | 0005 | A · Ingest | `ratios_quarterly.published_at` (point-in-time), `macro_meta.freq` thêm `annual` (World Bank). Đã chạy trên DB chung |
| 08/11 | 0006 | B · Analytics | `indicators_daily` thêm `rs_mom, dryup, udv50, tightness, beta252, ma50_slope10, ma200_slope20, base_status, breakout_date, value20`; `sector_waves` thêm `level, members`; ghi chú đơn vị/shape cho `scores_daily.pivot_dist/rs_ratio/rs_momentum/rationale`, `market_regime.breadth/rationale`, `sector_waves.share/d`, `signals.payload`. Đã chạy trên DB chung |
| 08/11 | — (Gateway/web) | D | Khoá theo gói trong `MarketContext`/`/universe`/`/overview`: số bị khoá đi qua dạng `0` + dấu khoá, không bao giờ là số thật. `regime.exposure = 0` + `regime.exposureLock` (Free, `regime.exposure`); `sector.foreignNet = 0` + `sector.flowLock {upgrade:'max'}` (Free/Pro, `sector_flows.foreign`), `sector.propNet = 0` + `sector.flowLock {upgrade:'pro'}` (Free, `sector_flows`). Dòng tiền chưa tính: `null` trên wire (0 ở web); chỉ `/overview` báo `flows` trong `meta.missing` (`/universe` và `/sectors/waves` thì không). Regime vắng: `meta.missing` có `regime`. Trang tiêu thụ dùng `isExposureLocked`, `isFlowLocked`, `isRegimeMissing` (`lib/market/context.ts`) trước khi in số |
| 08/11 | 0010 | F | GRANT SELECT app.alert_deliveries → hm_alerter (RETURNING/UPDATE của alerter) |
| 08/11 | — (không migration) | E | Contract Gateway trang phân tích trong `bff.openapi.yaml`: `/desk`, `/radar` (trang 50, `unlocked=` cho Free), `/screener?c=k:v,…` (`locked` = tiêu chí gói không dùng được), `/search?q=&limit=`, `/quotes?symbols=` (1–50; `items` + `unknown` không phải mã niêm yết + `noData` chưa có giá; giá nghìn ₫, Free chỉ thấy realtime sau 15 phút), `/compare?symbols=` (Free `{locked}`), `/stock/{s}/financials\|flows\|company\|news\|peers`, `/stock/{s}?access=teaser`. StockRow thêm `sectorId`, `pivotPrice` (`pivot` vẫn là % cách pivot), `missingScores`; analyst thêm `key`, `noScore`. E đọc `financial_statements` theo mã VCI của A: isa3 (ngân hàng isb38) doanh thu, isa5 LN gộp, isa16 LNTT, isa22 LNST cổ đông mẹ, bsa53 tổng TS, bsa2 tiền, bsa56+bsa71 nợ vay, bsa78 VCSH, cfa18 CFO, cfa19 capex; chỉ kỳ `YYYYQn`. `ratios_quarterly` roe/roa/eps_yoy/rev_yoy là **số thập phân** (0.197 = 19,7%), Gateway nhân 100. Entitlement Go thêm `DeskExtraPerDay`, `CompareMax`, `ScreenerSaved`, `SectorForeignFlows` (khớp `entitlements.yaml`, có test) |
| 08/11 | 0007 | C | `mkt.quotes_snapshot.last_v` (KL khớp gần nhất, cổ phiếu). Contract: `/internal/v1/board` + `BoardQuote/BoardRow/BoardIndex/BoardView`; Redis `quote:{SYM}`, `index:{CODE}`, `rt:demand`, `rt:status` |

## 4. Workstream và quyền sở hữu file

Mỗi workstream là một session riêng, một worktree/nhánh riêng, merge vào `dev` qua conductor. Chỉ sửa file mình sở hữu; file chung (§4.1) chỉ được thêm đoạn nhỏ, không sửa đoạn của người khác.

| WS | Phạm vi | Sở hữu | Migration giữ chỗ | Cổng dev |
|---|---|---|---|---|
| **A · Ingest** | Toàn vũ trụ mã (~1.600) + 5 chỉ số: symbols + ICB + `sector_code`, `mkt.sectors` (slug/short), EOD 10 năm, khối ngoại/tự doanh ngày, BCTC + chỉ số tài chính, hồ sơ, cổ đông, sự kiện quyền, tin (summary + mã liên quan), vĩ mô, lịch giao dịch; scheduler theo `04`; `task ingest:*` | `services/py/ingest/**`, `services/py/common/**` | 0005 | — |
| **B · Analytics** | Toàn bộ `10`: chỉ báo, nền/pivot/stage, 6 nhà phân tích, hội tụ, Early Score, verdict, trade plan (`plan` JSONB như seed), `rationale` tiếng Việt theo quy tắc, RRG ngành (+delta/share/flows), regime, breadth, brief, signals; CLI `hm-analytics run daily`; `task analytics:*` | `services/py/analytics/**` | 0006 | 8090 |
| **C · Realtime** | `cmd/ingest-rt` (DNSE WS: auth HMAC, ≤10 kết nối × 100 stream, reconnect 8h, ping/pong; ưu tiên chỉ số + VN30 + mã có người xem), ghi snapshot + nến 1m, Redis pub/sub; WS hub trong Gateway (tier-aware), `/internal/v1/board`; web: proxy `/ws`, hook giá live thay giả lập trong `hm-state.tsx`, trang **Bảng giá** với sổ lệnh thật, nến 1m cho Max | `services/gateway/cmd/ingest-rt/**`, `internal/realtime/**`, `internal/bff/routes_realtime.go`, `apps/web/src/lib/live/**`, `features/board/**`, phần live của `lib/hm-state.tsx` | 0007 | gw 8091 · web 3201 |
| **D · Trang thị trường** | Tổng quan, Chiến lược, Sóng ngành, Vĩ mô, Tin tức + chi tiết, dữ liệu landing (`loadLanding`), thay `MarketContext` (`/universe`) | `internal/bff/routes_market.go`, `internal/store/market.go`, `store.Overview` thật, `apps/web/src/features/{overview,strategy,sectors,macro,news}/**`, `features/landing/data.ts`, `lib/market/context.ts`, route file các trang này | 0008 | gw 8092 · web 3202 |
| **E · Trang phân tích** | Bàn phân tích, Radar, Bộ lọc (lọc ở server), Cổ phiếu (mọi khối thật, bỏ ghép snapshot), So sánh mã, tìm mã (palette), hạn mức Free 5 mã/ngày phía server | `internal/bff/routes_analysis.go`, `internal/store/analysis.go`, `store.Stock` thật, `apps/web/src/features/{analysis,screener,stocks}/**`, `features/ai/{ComparePage.tsx,compare.ts}`, `lib/market/{market.server.ts,fundamentals.ts,api.ts}`, `components/shell/CommandPalette.tsx` | 0009 | gw 8093 · web 3203 |
| **F · Workspace, cảnh báo, AI** | Watchlist/Danh mục/Nhật ký dùng giá thật (bỏ `lib/market.ts` legacy, validate mã ở server), Cảnh báo → `app.alert_rules` + `cmd/alerter` (đánh giá trên quotes/scores, gửi email SMTP + in-app), chuông Topbar, Thông báo trong Cài đặt, Agents → `app.agents` + worker, Hỏi AI server-side + quota | `services/gateway/cmd/alerter/**`, `internal/alerter/**`, `apps/web/src/features/{workspace,alerts,journal,portfolio}/**`, `features/ai/**` (trừ Compare), `lib/workspace*.ts`, `lib/AppProvider.tsx`, `server/**` (trừ `auth.server.ts`), `components/shell/Topbar.tsx` | 0010 | gw 8094 · web 3204 |

### 4.1 File chung: quy tắc

- `internal/bff/bff.go`, `internal/store/store.go`, `postgres.go`, `cmd/api/main.go`: chỉ thêm field/khởi tạo cho workstream của mình. Store mới khai báo interface riêng (`store.MarketStore`, `store.AnalysisStore`) trong file riêng, cài trên `*Postgres` (dùng `p.Pool()`), handler lấy qua type assertion.
- `apps/web/src/lib/market/{types.ts,source.ts,gateway.ts}`: thêm type/method mới ở cuối file, không đổi cái đã có. Gọi Gateway qua `gatewayClient().json<T>(path, ctx)`; ctx lấy từ `currentTier()`.
- `packages/contracts/bff.openapi.yaml`: mỗi workstream thêm path/schema của mình rồi `pnpm --filter @horsemoon/contracts gen`. Xung đột trong `gen/ts/gateway.ts` thì conductor sinh lại.
- `Taskfile.yml`, `infra/*`: thêm task/biến mới, không đổi task cũ.
- `docs/11-web-as-built.md`: mỗi workstream cập nhật đúng hàng route/mục của mình.

### 4.2 DB dev dùng chung

- Mọi worktree dùng chung Postgres local (`localhost:5432/horsemoon`). **Cấm** `task db:reset`, `DROP`, `TRUNCATE` trên DB này. Migration mới: chạy file của mình bằng `psql` (như `task db:migrate` nhưng một file), báo conductor.
- Test tích hợp tạo DB riêng `horsemoon_test_<ws>` (hoặc schema tạm) và tự dọn.
- A nạp dữ liệu thật vào DB chung sớm nhất có thể (ưu tiên: symbols + sectors → EOD → flows → BCTC → tin → vĩ mô). B chạy analytics lên DB chung. C/D/E/F đọc dữ liệu đó.

## 5. Định nghĩa hoàn thành (mỗi workstream)

1. Không còn import `snapshot`/`src/data/*`/`lib/market.ts` (legacy)/`fixtures.ts` trong đường chạy của trang mình sở hữu (trừ test).
2. Mỗi số hiển thị trên trang đối chiếu được với một hàng trong `mkt.*`/`app.*` (instinct `look-at-rendered-page-after-data-source-change`). Khối thiếu dữ liệu hiện `ErrorState`/`EmptyState` qua `meta.missing`, không bịa số.
3. Shape theo tier ở Gateway (`entitlements.yaml`), có test cho Free/Pro/Max.
4. `task test`, `task lint`, `pnpm build` (gồm `check:bundle`) xanh; Python `uv run pytest`, `ruff`.
5. Adapter/nguồn mới chạy ít nhất một lần với API thật, quirk nào lộ ra có test hồi quy.
6. Job ingest/analytics trả lỗi khi 0 dòng (instinct `no-zero-output-success-in-jobs`).
7. Cập nhật `docs/11` và bảng §3.1 nếu đổi contract.
8. Commit trên nhánh của workstream; báo conductor tên nhánh, migration đã chạy, lệnh để kiểm.

## 6. Thứ tự merge và tích hợp

1. A, B (dữ liệu) → 2. D, E (đọc dữ liệu) → 3. C, F (realtime, cảnh báo dựa trên quotes) → 4. Conductor: đặt `HM_MARKET_SOURCE=gateway` làm mặc định, xoá snapshot khỏi đường chạy, `pnpm test:e2e`, `verify.mjs`, kiểm từng trang trong trình duyệt.
