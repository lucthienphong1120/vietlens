# 06 · Kế hoạch nâng cấp từ UI hiện có (`apps/web/`, trước đây `horsemoon/`)

> Nguyên tắc: **không viết lại UI**. Giữ nguyên TanStack Start, design system (`theme.css`, `components/ui.tsx`), route và các trang đã có. Nâng cấp theo thứ tự: tách nguồn dữ liệu → nối dữ liệu thật → thêm chiều sâu cho từng trang → thêm gói trả phí.

## 1. Hiện trạng

> Bảng dưới là khảo sát **trước** khi port (07/11/2026 sáng). Trạng thái **sau** khi port xong UI nằm ở cột cuối; chi tiết đầy đủ ở [11-web-as-built.md](11-web-as-built.md).

| Lớp | Khi khảo sát | Sau khi port UI |
|---|---|---|
| Framework | TanStack Start + React 19 + Tailwind v4 + Zod 4, pnpm, Vite 8, TS 7 | Giữ nguyên |
| Route | 17 route | 24 route (19 trong `/dashboard`): thêm Vĩ mô, Bộ lọc, Bảng giá, Cảnh báo, Hỏi AI, Agents, So sánh mã, Design System (dev) |
| UI kit | `components/ui.tsx`, `AppShell.tsx`, theme lime/ink | ✅ Đủ primitives của prototype (`Locked`, `Freshness`, `Skeleton`, `EmptyState`, `ErrorState`, `Dialog`, `Tabs`…); shell tách thành `components/shell/*`; theme sáng/tối |
| Dữ liệu thị trường | `src/data/*.json` import tĩnh ở 13 file | ⚠ `MarketSource` + `snapshotSource` đã có; còn `lib/market.ts` (chỉ test dùng) và `lib/market/fundamentals.ts` đọc thẳng `data/company.json` (`11` §4.4) |
| Biểu đồ | Hình học SVG vẽ sẵn, 20 mã | ✅ `CandleChart`/`ChartPage` đọc OHLCV từ Gateway (`getBars`). `data/charts/*.json` đã xoá ngày 07/11/2026 |
| Radar | Dùng chung AnalysisPage | ✅ Mode radar riêng + `RadarScatter`, Free top 10 |
| Sóng ngành | Nút tuyệt đối trong hộp | ✅ `RRGChart` có đuôi 0/4/12 tuần theo gói |
| Chiến lược | Form phân bổ vốn | ✅ Thang regime, phân bổ theo ngành, quy mô vị thế cố định rủi ro |
| Auth | Server functions + `node:sqlite`, bcrypt, `hm_session` | Đã chuyển sang Postgres (`app.users`/`app.sessions`, `0002`); thêm đăng xuất thiết bị khác, xuất dữ liệu, xoá tài khoản |
| Workspace | 1 JSON blob/user + `revision` | Blob mở rộng: `screens`, `alerts`, `notify`, `agents`, `agentRuns`, `comparisons` (`11` §7.2) |
| Gói | Ghi cứng "gói Free", Pricing USD | ⚠ Tier server-side (`tier.server.ts`, hiện `max`); landing không còn pricing. Chưa có subscription/billing |
| Test | Vitest 15 + Playwright 9 + `verify.mjs` 69 URL | Vitest 48 · Playwright 23 · `verify.mjs` 76 URL |
| Git | 1 commit, nhiều file chưa track | ✅ Monorepo đã commit |

## 2. Điều chỉnh kiến trúc để tận dụng code hiện có

Thay cho phương án "Go là BFF duy nhất" ở `02-architecture.md`:

```
Browser ──► TanStack Start (apps/web)  ◄── public duy nhất
              │  • SSR + route loaders + TanStack Query
              │  • BFF-Edge: session (hm_session), entitlements, billing, workspace  ← code đã có
              │  • gọi Gateway qua mạng nội bộ, gửi kèm X-HM-Tier / X-HM-User (JWT nội bộ ký HMAC)
              ▼
           Go Data Gateway (services/gateway)  ◄── chỉ nội bộ
              • /internal/v1/* market data đã ghép, đã shape theo tier
              • ACL/Adapter, cache L2/L3, breaker, fallback (giữ nguyên 03-data-gateway.md)
              • WS hub: browser nối qua /ws trên cùng domain (reverse proxy) bằng token ngắn hạn do TanStack cấp
              ▼
           Postgres/Timescale · Redis · NATS · Python ingest/analytics
```

**Lý do:**
- Auth, khóa lạc quan workspace và Zod schema đã viết và đã có test ở TanStack, không phải viết lại bằng Go.
- Chỉ một origin public, cookie same-site, không phải cấu hình CORS.
- Go tập trung vào thế mạnh: I/O đồng thời, cache, realtime.
- Entitlement được **quyết định** ở TanStack (đọc subscription), còn **áp dụng** ở Go (shape dữ liệu theo tier trong header đã ký). Như vậy cache của Go vẫn theo key `{tier}`.

## 3. Refactor nền tảng (làm trước mọi tính năng)

### R1 · Đưa vào monorepo, giữ lịch sử git ✅ (07/11/2026)

> Đã làm: `.git` chuyển lên gốc workspace, app nằm ở `apps/web` (package `@horsemoon/web`), `pnpm-workspace.yaml` + lockfile ở gốc. Đã commit.

```bash
cd horsemoon && git add -A && git commit -m "chore: track full project before monorepo move"
# Đưa repo lên làm gốc workspace, chuyển app vào apps/web
mv horsemoon/.git ./.git && git mv <các file> apps/web/   # hoặc dùng script, kiểm tra kỹ
```
- `pnpm-workspace.yaml` ở gốc: `apps/*`, `packages/*`. Xóa `pnpm-workspace.yaml` riêng trong app.
- Đưa `docs/` vào repo.

### R2 · Tách nguồn dữ liệu: `MarketSource` (thay đổi quan trọng nhất) · 🟡 một phần

> Đã có interface + `snapshotSource` và `api.ts` (server fn); phần lớn trang đọc qua loader. Chưa xong: `lib/market.ts` (chỉ test dùng) và `lib/market/fundamentals.ts` đọc thẳng `data/company.json` (`11` §4.4–4.5). Interface thực tế khác bản phác dưới đây: có thêm `quotes`, `symbolSearch`; chưa có `regime` (nằm trong `overview`), `newsArticle`, `macro`. Xem `11` §4.1.

Hiện tại các component gọi `stocks`, `sectors`, `news` một cách **đồng bộ**. Chuyển sang:

```ts
// packages/contracts → sinh ra types; apps/web/src/lib/market/source.ts
export interface MarketSource {
  overview(): Promise<OverviewView>
  desk(q: DeskQuery): Promise<Page<StockRow>>
  radar(q: RadarQuery): Promise<Page<RadarRow>>
  sectorWaves(q: { level: 1 | 2 | 3; tail: number }): Promise<SectorWavesView>
  stock(symbol: string): Promise<StockView | null>
  bars(symbol: string, tf: '1D' | '1m', from: string): Promise<BarsColumnar>
  news(q: NewsQuery): Promise<Page<NewsItem>>
  regime(): Promise<RegimeView>
}
// Cài đặt 1: snapshotSource: đọc src/data/*.json hiện có → test & dev offline vẫn chạy
// Cài đặt 2: gatewaySource: fetch Go /internal/v1/* (chỉ chạy server-side)
export const market = process.env.HM_MARKET_SOURCE === 'gateway' ? gatewaySource : snapshotSource
```

```ts
// apps/web/src/lib/market/api.ts: server functions là cầu nối duy nhất từ client
export const getStock = createServerFn({ method: 'GET' })
  .validator(z.object({ symbol: z.string().regex(/^[A-Z0-9]{3,10}$/) }))
  .handler(async ({ data }) => {
    const tier = await currentTier()          // đọc subscription từ session
    return market.stock(data.symbol, { tier }) // Go shape theo tier
  })
```

Mỗi trang chuyển sang **route loader + TanStack Query** (đã chốt, cách dùng ở `12` Q6) (`@tanstack/react-query` + `ensureQueryData` trong loader để SSR có dữ liệu, client tự refetch theo `staleTime`):

| File đang import `lib/market` | Thay bằng |
|---|---|
| `routes/dashboard.co-phieu.$symbol.tsx` | loader `getStock` + `notFound()` khi null |
| `features/overview/OverviewPage.tsx`, `IndexChart.tsx` | `useSuspenseQuery(overviewQuery)` |
| `features/analysis/AnalysisPage.tsx`, `StockTable.tsx` | `deskQuery(filters)`: lọc/sắp xếp/phân trang **ở server** (1.600 mã) |
| `features/sectors/SectorsPage.tsx` | `sectorWavesQuery` |
| `features/news/NewsPage.tsx`, `routes/dashboard.tin-tuc.$slug.tsx` | `newsQuery`, `newsArticleQuery` |
| `features/workspace/*` (Watchlist, Journal, TradeForm, Portfolio) | `quotesQuery(symbols)` để lấy giá; danh sách mã cho ô tìm kiếm dùng `symbolSearch` |
| `components/AppShell.tsx` (tìm mã) | `symbolSearch(q)` có debounce |
| `lib/market.ts` | Chỉ giữ hàm format (`price`, `percent`, `money`, `tone`, `normalize`) |

**Thứ tự an toàn:** tạo `MarketSource` + `snapshotSource` → chuyển từng trang (Playwright phải xanh sau mỗi trang) → bật `gatewaySource` qua biến môi trường.

### R3 · Contract chung · 🟡 schema có, codegen chưa nối (`12` Q10)
`packages/contracts`: JSON Schema cho `StockView`, `StockRow`, `SectorWave`, `NewsItem`, `Bars`… Sinh TS (web), Go (gateway), Pydantic (Python). Snapshot JSON hiện tại dùng làm **fixture đầu tiên** cho contract test.

### R4 · Postgres thay SQLite cho tài khoản · ✅ đã làm (ADR 0002; `app.users`/`app.sessions` ở `0002`)
- Giữ API của `account.server.ts` / `server/workspace.ts`, lớp DB chạy qua `server/pg.server.ts`.
- Không còn `.data/horsemoon.sqlite`; tài khoản và workspace nằm trong Postgres.
- Migrations (theo ADR 0002): một thư mục goose `db/migrations`, schema `mkt` (thị trường) và `app` (người dùng), mỗi service một role. `app` có users, sessions, accounts, verifications, jwks, workspaces (`0002`), alert/notify/agents/usage (`0004`), outbox/subscriptions (`0001`).

### R5 · Thành phần UI dùng chung mới (`components/ui.tsx`) · ✅ xong
> Đã có thiết kế trong `prototype/HorseMoon.jsx`. Danh sách đầy đủ và nơi đặt file: `09-ui-ux-handoff.md` §3.
- `<Locked need="pro">…</Locked>`: làm mờ nội dung kèm CTA. Server gửi `{ locked: true }`, component chỉ hiển thị trạng thái đó.
- `<Freshness meta={…} />`: `● Realtime` / `◐ Trễ 2 phút` / `○ Đóng cửa 06/11`, đọc từ `meta` của Gateway.
- `<Skeleton/>`, `<SectionError retry/>` cho phần nằm trong `meta.missing`.
- `<CandleChart/>`: đã làm bằng SVG tự viết (không dùng `lightweight-charts`), đọc OHLCV, có overlay vùng mua/SL/TP. Giữ màu theo theme.

## 4. Nâng cấp theo từng trang

> **11/12/2026:** phần UI của mọi dòng dưới đây đã làm xong và phần lớn đã nối Gateway, trừ các route chưa có thiết kế (`/ma`, `/nganh`, `/thanh-toan`). Cột "Nâng cấp" giờ chủ yếu là phần **backend còn thiếu**. Cột "Đã có" giữ nguyên để đối chiếu lịch sử. Hiện trạng từng route: `11` §2.

| Trang (route) | Đã có | Nâng cấp | Tính năng spec |
|---|---|---|---|
| Landing `/` | Đầy đủ section, 3D | Không còn khối pricing; QuoteStrip/MarketStrip dùng giá thật (cache CDN) | F-01, F-06 |
| **Mới** `/ma/$symbol`, `/nganh/$slug` | — | Trang SEO công khai, SSR + `Cache-Control: s-maxage`, dùng lại `StockDetailPage` ở chế độ rút gọn | F-02, F-03 |
| Tổng quan `/dashboard` | Cơ hội hôm nay, IndexChart, MarketPulse, MarketBrief | Chỉ số realtime (WS), độ rộng thị trường, khối ngoại/tự doanh, heatmap ngành, **thẻ Market Regime + tỷ trọng khuyến nghị**; ngày/trạng thái phiên tính động (đang ghi cứng "05/11 · Đã đóng cửa") | F-10, F-11 |
| Chiến lược `/dashboard/chien-luoc` | Form phân bổ vốn | Đọc regime → giới hạn tỷ trọng; playbook theo regime; quy mô vị thế = vốn × R% ÷ SL%; lấy danh sách ứng viên từ Bàn phân tích | F-12 |
| Sóng ngành `/dashboard/song-nganh` | Bản đồ RS/Momentum, chi tiết ngành | RRG SVG có đuôi 4–12 tuần, chọn cấp ICB, dòng tiền ngành, lịch sử pha | F-20, F-21 |
| Bàn phân tích `/dashboard/ban-phan-tich` | Bộ lọc, bảng, 7 vai trò | Lọc/phân trang ở server cho ~1.600 mã, filter qua URL search params, preset trọng số 6 chuyên viên (Pro/Max) | F-30, F-31 |
| Radar `/dashboard/radar` | Dùng chung AnalysisPage | Tách `RadarPage`: thẻ Early Score, khoảng cách pivot, Vol/TB20, RS, pha ngành; tự refresh theo gói; nút "Đặt cảnh báo" | F-40 |
| **Mới** `/dashboard/bo-loc` | — | Screener builder, lưu bộ lọc | F-41 |
| **Mới** `/dashboard/canh-bao` | — | CRUD rule, kênh (Email/Telegram/Push/Zalo), lịch sử gửi | F-42 |
| Cổ phiếu `/dashboard/co-phieu/$symbol` | Lead, kế hoạch, chart, 6 góc nhìn, tin, cùng ngành | `CandleChart` OHLCV thật + MA/RSI/MACD/pivot; tab BCTC/định giá/cổ đông/khối ngoại; giá realtime; kế hoạch bị `Locked` với gói Free; lịch sử điểm hội tụ | F-50, F-51 |
| **Mới** `/dashboard/bang-gia` | — | Bảng giá realtime theo watchlist/ngành (WS) | F-52 |
| Tin tức `/dashboard/tin-tuc` | Danh sách + chi tiết, sắc thái | Tin thật từ crawler, phân trang, lọc theo mã/tác động. Bài chi tiết chỉ hiện tóm tắt + link nguồn (bản quyền) | F-60 |
| **Mới** `/dashboard/vi-mo` | — | Lãi suất, tỷ giá, CPI, liên kết với ngành | F-61 |
| Watchlist / Danh mục / Nhật ký | CRUD đầy đủ, tính giá vốn/lãi lỗ | Giá realtime, nhiều watchlist, nhập CSV giao dịch, so sánh với VNINDEX, báo cáo hiệu suất | F-70..F-74 |
| **Mới** `/dashboard/hoi-ai`, `/dashboard/agents` | — | Engine `AiResponse` chạy phía server (`12` Q7); Agents có scheduler + worker thật (`12` Q8) | F-35, F-36 |
| **Mới** `/dashboard/so-sanh` | — | BCTC thật thay `fundamentals.ts`; dữ liệu lấy theo 2–4 mã thay vì cả vũ trụ (`12` Q4) | F-51 |
| Cài đặt `/dashboard/cai-dat` | Hồ sơ, đổi mật khẩu | Gói hiện tại thật, lịch sử thanh toán, nâng/hạ gói, liên kết Telegram/Zalo, quản lý thiết bị | F-90, F-91 |
| **Mới** `/thanh-toan` | — | Checkout VietQR (PayOS/SePay), trang kết quả, webhook | F-91 |
| **Mới** `/admin/*` | — | Provider health, ingest runs, data quality, user/gói, duyệt Market Brief | F-99 |

Thiết kế chuẩn của các trang nằm ở `prototype/HorseMoon.jsx`. Trạng thái thiết kế từng màn, ánh xạ component và thứ tự port: [09-ui-ux-handoff.md](09-ui-ux-handoff.md). Riêng màn Admin Data Gateway vẫn chỉ có bản phác trong `prototype/index.html`.

## 5. Lộ trình nâng cấp (thay Phase 0–1 trong `05-roadmap.md`)

| Sprint | Việc | Kết quả kiểm chứng | Trạng thái (11/12) |
|---|---|---|---|
| S1 (tuần 1–2) | R1 monorepo + commit; R3 contracts từ snapshot; R2 `MarketSource` + `snapshotSource`; chuyển `co-phieu/$symbol` và Tổng quan sang loader | `pnpm test`, `test:e2e`, `verify` vẫn xanh; UI không đổi | ✅ |
| S2 (tuần 3–4) | Chuyển nốt các trang còn lại; `Locked`/`Freshness`/`Skeleton`; `CandleChart` đọc OHLCV từ snapshot | Không còn file nào import `src/data/*.json` ngoài `snapshotSource` | 🟡 UI xong (cả các màn mới của Prompt A–C); còn `lib/market.ts` và `lib/market/fundamentals.ts` (`11` §4.4) |
| S3 (tuần 5–6) | **Lát cắt dọc đầu tiên** (`12` §4) → `docker-compose` (Postgres+Timescale, Redis); Python ingest EOD + analytics v1; Go gateway `/internal/v1/stock`, `/desk`, `/overview` | `HM_MARKET_SOURCE=gateway` → trang cổ phiếu chạy bằng dữ liệu thật | ✅ ADR 0001–0003; vertical slice và các route đã có |
| S4 (tuần 7–8) | R4 Postgres cho tài khoản (+ tách bảng theo `12` Q3); Sóng ngành RRG thật; Regime + Chiến lược; thay `MarketContext` (`12` Q4) | Toàn bộ dashboard chạy bằng dữ liệu thật EOD | ✅ Users/sessions ở `0002`, bảng alert/notify ở `0004` |
| S5+ | Realtime + WS, cảnh báo, Trợ lý AI/Agents thật, billing, SEO pages… theo Phase 2–5 trong `05-roadmap.md` | | 🟡 Realtime, WS, cảnh báo và Hỏi AI/Agents đã có; billing/SEO/public API chưa |

## 6. Rủi ro khi nâng cấp

- **SSR + dữ liệu bất đồng bộ:** component đang đọc dữ liệu đồng bộ. Khi chuyển sang Query, cần `ensureQueryData` trong loader, nếu không trang sẽ nháy trạng thái loading khi SSR.
- **Tìm kiếm trong `AppShell`** đang lọc client-side trên 39 mã. Với 1.600 mã cần endpoint search (ưu tiên prefix theo mã, sau đó tên không dấu).
- **Chart hiện tại phụ thuộc hình học vẽ sẵn.** Đổi sang `CandleChart` sẽ thay đổi giao diện, cần cập nhật ảnh chụp/kiểm thử Playwright liên quan.
- **`node:sqlite` đã bỏ**; `hygiene.test.ts` chặn import trở lại.
