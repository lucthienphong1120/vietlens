# 11 · Web app hiện trạng (as-built) & các seam tích hợp

> Phiên bản: v1.1 · 11/12/2026 · Khảo sát trên monorepo hiện tại (web đọc Gateway mặc định).
> Mục đích: mô tả **đúng những gì `apps/web/` đang làm**, chỉ ra từng chỗ đang dùng dữ liệu giả và chỗ cần thay khi nối backend. Đây là đầu vào cho việc thiết kế kiến trúc ở [12-architecture-exploration.md](12-architecture-exploration.md).
> Tài liệu này mô tả hiện trạng. Thiết kế đích nằm ở `02`, `03`, `06`. Khi code đổi thì cập nhật file này.

## 0. Tóm tắt

- **UI dashboard đã port xong toàn bộ từ `prototype/HorseMoon.jsx`**: 19 màn dashboard, landing mới (hero canvas + chuyện phương pháp cuộn-ghim), 3 trang auth, Design System nội bộ, theme sáng/tối.
- **Dữ liệu thị trường mặc định đọc Go Gateway** qua loader server (`lib/market/pages.server.ts`, `market.server.ts`); snapshot `src/data/*.json` chỉ còn cho test/offline (`HM_MARKET_SOURCE=snapshot`).
- **Tài khoản và workspace chạy thật** trên Postgres (schema `app`, driver `pg`), tài khoản do Better Auth xử lý qua `/api/auth/*`, workspace qua TanStack server functions. Workspace nằm trong các bảng `app.workspace_*` (`0022`), có `revision` để khóa lạc quan; blob cũ chỉ còn là nguồn migrate một lần.
- **Gói (tier) do server quyết định** (`server/tier.server.ts`): đọc `app.subscriptions`, mặc định `HM_DEFAULT_TIER=max`. Chưa có billing hay paywall theo gói đã thanh toán.
- **Hỏi AI / Agents / So sánh mã không gọi LLM.** `features/ai/engine.ts` dựng câu trả lời theo kịch bản từ dữ liệu đã tính.
- Backend (`services/gateway`, `services/py`) đã chạy; web gọi Gateway qua server function và đọc Postgres cho tài khoản/workspace.

## 1. Stack & cách chạy

| Hạng mục | Giá trị |
|---|---|
| Framework | TanStack Start `1.169` + TanStack Router `1.170` (file routes, `routeTree.gen.ts`), React 19.3, Vite 8, TypeScript 7 |
| Style | Tailwind v4 (`@tailwindcss/vite`), `theme.css` (token gốc từ thiết kế tham chiếu), `styles/hm.css` (token dark/light của design system mới) |
| Validation | Zod 4 (`lib/workspace.ts`, search params) |
| 3D | `three` 0.187 (chỉ còn trong `features/landing/desk3d/`, không được import; landing không dùng) |
| Server | `server.mjs` (srvx) cho production; dev bằng Vite trên cổng 3000 |
| DB / auth | Postgres schema `app` (`db/migrations/0002_app_auth.sql`), `pg` Pool qua kysely `PostgresDialect` (`server/pg.server.ts`); Better Auth 1.7 (`server/auth.server.ts`) |
| Node / pnpm | Node ≥ 22.13, pnpm ≥ 11.10 |
| Dependency khai báo nhưng chưa dùng | Không còn: `drizzle-orm`, `openai` đã gỡ ngày 07/11/2026 (`12` §3); `drizzle-orm` sẽ thêm lại khi làm phần DB (ADR 0002) |

Lệnh: `pnpm dev`, `pnpm build && pnpm start`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm verify` (xem `apps/web/README.md`).

Biến môi trường đang dùng:

| Biến | Mặc định | Tác dụng |
|---|---|---|
| `PORT` | 3000 | Cổng production server |
| `WEB_DATABASE_URL` | — | Postgres của web, role `hm_web` |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | — | Secret (≥ 32 ký tự) và URL gốc; URL là `iss` của token gửi Gateway |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | trống | Đủ cả hai thì bật Google |
| `SMTP_URL`, `MAIL_FROM` | `smtp://localhost:1025` | Email xác minh, đặt lại mật khẩu (dev: Mailpit) |
| `HM_ADMIN_EMAILS` | trống | Email admin, phân tách bằng dấu phẩy; chỉ đặt trong `infra/.env` |
| `BETTER_AUTH_API_KEY` | trống | Tuỳ chọn, bật plugin `dash()` (dashboard Better Auth); gửi sự kiện ra ngoài, xem `apps/web/README.md` |
| `NODE_ENV=production` | — | Cookie phiên có `Secure` |

Gateway cần `HM_AUTH_JWKS_URL` và `HM_AUTH_ISSUER` để xác minh token người dùng.
| `VITE_HM_DEMO_TIER_SWITCH` | bật ở dev | Hiện công tắc Free/Pro/Max + công tắc độ tươi dữ liệu; mở `/dashboard/design-system` |
| `VITE_HM_LIGHT_THEME` | `1` | `0` thì ẩn nút đổi theme, cố định nền tối |
| `HM_MARKET_SOURCE` | `gateway` | `snapshot` để dùng fixture `src/data` cho test/offline (`market.server.ts`) |

## 2. Bản đồ route

Ký hiệu nguồn dữ liệu: **S** = `MarketSource` (snapshot), **G** = server fn → Go Gateway → Postgres (`lib/market/pages.ts`, từ 08/11/2026), **C** = `loadMarketContext()` (G: `/internal/v1/universe`), **W** = workspace (server fn / localStorage), **F** = fixture riêng trong feature, **A** = tài khoản (server fn).

| Route | File trang | Loader | Dữ liệu | F-xx | Ghi chú |
|---|---|---|---|---|---|
| `/` | `features/landing/LandingPage.tsx` | `loadLanding()` → `getLanding()` | G (`/overview`, `/universe` shape Free; `/stock/SSI` shape Pro chỉ cho kế hoạch mã minh hoạ), F (`landing/content.ts`) | F-01, F-06 | Hero canvas với quả cầu kính (mã của phiên + BTC/ETH/SOL/vàng trang trí, không kèm giá) và thẻ số liệu ngành nổi trên sóng, dải giá, manifesto + bức tường số liệu 3D, chuyện phương pháp 4 chương (ghim khi ≥ 1024×620), tính năng (đồng hồ chế độ thị trường), persona (coverflow 3D), FAQ, màn kết. Gateway sập hoặc chưa có mã được chấm điểm → `LandingStatic` (hero + FAQ + màn kết, không số liệu) |
| `/sign-in`, `/sign-up` | `features/auth/AuthPage.tsx` | — | A | F-90 | Email + mật khẩu (phải xác minh email), Google khi có `GOOGLE_*` |
| `/forgot-password`, `/reset-password` | inline trong route | — | A | F-90 | Gửi email đặt lại mật khẩu (Better Auth), luôn báo chung chung |
| `/dashboard` (layout) | `components/AppShell.tsx` | — | — | — | Sidebar, Topbar, palette, mobile tab bar, drawer, footer |
| `/dashboard/` | `features/overview/OverviewPage.tsx` | `getOverview()` | G `/overview` | F-10, F-11 | Chỉ số (`ohlcv_daily` ×100, Pro/Max dùng `index_snapshot` khi mới hơn), VNINDEX 126 phiên + FTD, regime (Free khoá tỷ trọng), độ rộng (`market_breadth` hàng `ALL`), **Thay đổi hôm nay** (`changes`: mã có verdict ở phiên chấm điểm mới nhất khác phiên trước của chính nó trong `scores_daily`, cộng mã có tín hiệu `breakout` cùng ngày từ `mkt.signals`; tốt lên → breakout → xấu đi, mã trong watchlist xếp trước ở web), heatmap ngành cấp 2, cơ hội (early/entry), top 10 tăng đột biến (change > 0, volX ≥ 1,3) / giảm mạnh (change < 0), cả hai lọc GTGD ≥ 1 tỷ ₫ và chỉ mã có giao dịch ở 2 phiên gần nhất liền nhau, cùng nguồn universe với cơ hội, dòng tiền ngành (tự doanh Pro+, khối ngoại Max), brief, tin (Free trễ 1 giờ). Khối thiếu → `meta.missing` |
| `/dashboard/strategy` | `features/strategy/StrategyPage.tsx` | C + `getRegimeScreen()` | G `/universe` + `/regime` | F-12 | Thang regime, lịch sử chế độ theo phiên (Max), ngày phân phối (đếm), phân bổ theo ngành (Free khoá cùng tỷ trọng), quy mô vị thế. Thiếu regime → một EmptyState |
| `/dashboard/sectors` | `features/sectors/SectorsPage.tsx` | `getSectorWaves({level})` | G `/sectors/waves` | F-20, F-21 | `RRGChart`; Gateway cắt đuôi 0/4/12 tuần và trần cấp ICB 1/2/3 theo gói; `?level=` đổi cấp; 5 mã dẫn dắt mỗi ngành theo `icb_l*` |
| `/dashboard/macro` | `features/macro/MacroPage.tsx` | C + `getMacro()` | G `/macro` (`macro_meta`, `macro_series` 60 điểm) | F-61 | Ô KPI + biểu đồ mỗi chuỗi; ma trận tác động ngành chỉ Max (bảng quy tắc ở Gateway); nhận định và lịch sự kiện chưa có nguồn → EmptyState |
| `/dashboard/news` | `features/news/NewsPage.tsx` | `getNews(search)` | G `/news` | F-60 | 20 tin/trang, lọc `?symbol=&sentiment=&impact=&page=` ở server; Free trễ 1 giờ; lọc mức tác động chỉ Max |
| `/dashboard/news/$slug` | `NewsPage.tsx` (`NewsDetailPage`) | `getNewsArticle({slug})` | G `/news/{slug}` | F-60 | Tóm tắt + link bài gốc, không đăng lại toàn văn; 404 khi slug sai hoặc còn trong thời gian trễ của gói |
| `/dashboard/analysis` | `features/analysis/AnalysisPage.tsx` | `getDesk` → Gateway `/internal/v1/desk` | G (WS-E) | F-30 | Lọc, sắp xếp, trang 50 dòng chạy ở Gateway trên toàn bộ mã có điểm ngày gần nhất. Free: VN30 + 5 mã/ngày đếm ở server (`app.usage_counters`, `quota.server.ts`), mã khác là dòng teaser không điểm, hết lượt thì chỉ còn số đếm; lọc/sắp theo điểm chỉ áp lên dòng đầy đủ |
| `/dashboard/radar` | `AnalysisPage.tsx` (mode radar) + `RadarScatter.tsx` | `getDesk` → `/internal/v1/radar` | G (WS-E) | F-40 | `minEarly ≥ 65`, xếp theo Early. Free: top 10 của radar mặc định, bộ lọc chỉ áp trong 10 mã đó, phần còn lại là số đếm |
| `/dashboard/screener` | `features/screener/ScreenerPage.tsx` | `runScreener` → `/internal/v1/screener` | G (WS-E) + W (`screens`) | F-41 | 10 tiêu chí chạy ở Gateway (`internal/analysis/screener.go`), `criteria.ts` chỉ còn nhãn/ngưỡng; phễu và kết quả từ server, Free chỉ thấy mã VN30. Tiêu chí "khối ngoại ngành" chỉ Max (`sector_flows.foreign`). Lưu tối đa 0/3/30 (`screener.saved`) |
| `/dashboard/price-board` | `features/board/BoardPage.tsx` | C | **Gateway `/internal/v1/board`** (`getBoard`, `mkt.quotes_snapshot` từ DNSE) + WS hub (`useLiveQuotes`) | F-52 | Trần/sàn/TC, khớp, KL, NN mua/bán thật; sổ lệnh 3 bước HOSE / 10 bước HNX-UPCOM chỉ Max; Pro realtime không sổ lệnh; Free trễ 15 phút |
| `/dashboard/stocks/$symbol` | `features/stocks/StockDetailPage.tsx` | `getStockPage` → `/stock/{s}`, `/bars`, `/stock/{s}/financials\|flows\|company\|news\|peers` | G (WS-E) | F-50 | Mọi khối từ Gateway, không ghép snapshot: kết luận/luận điểm/6 nhà phân tích/chi tiết từ `scores_daily.rationale`, kế hoạch từ `scores_daily.plan` (Free khóa), BCTC theo số quý của gói, khối ngoại 20 phiên, cổ đông, sự kiện, hồ sơ, tin, cùng ngành (Free: VN30). Mỗi khối lỗi riêng → `meta.missing`; điểm NULL hiện "—". Free mở mã ngoài VN30 tốn 1 lượt; hết lượt nhận bản teaser không điểm. Mã chưa có → 404 |
| `/dashboard/ask-ai` | `features/ai/AIChatPage.tsx` | `getAiUsage()` | server fn `askAi` → engine quy tắc trên `mkt.*` (`server/ai.server.ts`) | — (mới) | Free 10 câu/ngày đếm ở `app.usage_counters` (khách: theo IP); Free chỉ chế độ nhanh; lịch sử chỉ trong phiên |
| `/dashboard/agents` | `features/ai/AgentsPage.tsx` | `getAgentsPage()` | `app.agents`, `app.agent_runs` + worker trong tiến trình web | — (mới) | 7 template; giới hạn 1/5/20 (`agents.max`); kết quả là `AiResponse` từ dữ liệu thật; "Chạy ngay" |
| `/dashboard/compare` | `features/ai/ComparePage.tsx` | `getCompare` → `/internal/v1/compare` | G (WS-E) + W (`comparisons`) | F-51 | BCTC thật (mã VCI trong `financial_statements`, TTM theo kỳ), chỉ số `ratios_quarterly`, trung vị ngành. `compare.max`: Free khóa, Pro 2, Max 4 |
| `/dashboard/factor-lab` | `features/factors/FactorLabPage.tsx` (+ `FactorTable`, `JobPanel`, `parts`) | `getFactorLab` → `/internal/v1/factors`, `/factors/ensemble`, `/backtests`, `/paper/book`, `/jobs/backtest/latest`; `getFactorIc` → `/factors/{name}/ic`; `getBacktestNav` → `/backtests/{id}/nav`; `submitBacktest` → `POST /jobs/backtest` | G (task 5a) | — (mới) | Pro trở lên: thư viện nhân tố với IC/RankICIR, tổ hợp hiện hành, chế độ thị trường, chu kỳ gần nhất, 4 backtest đóng băng với đường NAV, sổ giấy. Free và khách: mỗi khối là marker `{locked, upgrade}` từ Gateway, không có số và không gọi tiếp. Backtest tùy chỉnh (`JobPanel`) chỉ Max; lỗi 400/401/403/409/413 hiện thông báo riêng (`JOB_ERRORS`). Mỗi khối lỗi riêng → `ErrorState`; ngày `asOf` bằng 0 hiện "Chưa có ngày". Loader ở `lib/market/factors.server.ts`, giữ phía server |
| `/dashboard/hieu-suat-tin-hieu` | `features/factors/SignalPerfPage.tsx` | `getPublicPerformance` → `/internal/v1/performance/public` | G (task 5a) | — (mới) | Công khai cho mọi người, cùng số cho mọi gói. Hold-out và walk-forward của danh mục nhân tố so với danh mục đều và VNINDEX, kèm sổ giấy (hoặc "chưa bắt đầu"). Câu kết luận thẳng thắn: câu đầu cố định, câu "đạt X, thấp hơn VNINDEX Y" chỉ hiện khi danh mục thua trên hold-out (`holdoutVerdict`). Có `Disclaimer` dưới kết luận và sổ giấy |
| `/dashboard/watchlist` | `features/workspace/WatchlistPage.tsx` | — | W + `getQuotes` / `searchSymbols` (`MarketReader`) | F-70 | Mã validate với `mkt.symbols` ở server; Free 12 mã (`watchlist.max_symbols`) |
| `/dashboard/portfolio` | `features/workspace/PortfolioPage.tsx` | — | W (`trades`) + `getPortfolioView` (`server/portfolio.server.ts`) | F-71, F-74 | NAV time-weighted trên giá đóng cửa thật 60 phiên so với VNINDEX; thiếu dữ liệu → EmptyState |
| `/dashboard/tai-san` | `features/net-worth/NetWorthPage.tsx` | — | `getNetWorth` (`server/net-worth.server.ts`): `app.trades`, `app.assets`, `app.asset_prices`, `app.net_worth_months` + API dư nợ của app thẻ | — (mới) | Cần đăng nhập. Cổ phiếu, quỹ, vàng, tiền trừ nợ; tổng luôn bằng các dòng cộng lại (`lib/net-worth.ts`). Worker trong tiến trình web lấy giá quỹ (Fmarket) và vàng (vang.today, giá mua vào) mỗi 6 giờ và ghi điểm tháng; nguồn lỗi thì giữ giá cũ kèm ngày. Thiếu giá hoặc không đọc được dư nợ thẻ thì báo thiếu và không ghi điểm. Dư nợ thẻ chỉ hiện cho tài khoản `CARDS_DEBT_OWNER_EMAIL` |
| `/dashboard/journal` | `features/workspace/JournalPage.tsx` | — | W (`journal`) + `getJournalRows` + `features/journal/thesis.ts` | F-72 | Trường luận điểm, AI phản biện theo quy tắc trên hàng `scores_daily` thật |
| `/dashboard/alerts` | `features/alerts/AlertsPage.tsx` | `getAlertsPage()` | `app.alert_rules`, `app.alert_deliveries`, `app.notify_*` | F-42 | 6 loại rule; `cmd/alerter` gửi Email (SMTP) + Telegram (bot) + in-app; Web Push qua `push-worker`; Zalo/Webhook ghi `skipped` |
| `/dashboard/settings` | `features/workspace/SettingsPage.tsx` | — | W + A + `notify_prefs` | F-90, F-91 | Hồ sơ, đổi mật khẩu, đăng xuất thiết bị khác, Thông báo (giờ yên lặng, kênh theo loại sự kiện), xuất JSON (blob + bảng `app.*` của cảnh báo/agents), xoá tài khoản. Gói/hoá đơn/2FA chưa có |
| `/dashboard/design-system` | `features/design-system/DesignSystemPage.tsx` | `beforeLoad` chặn ngoài dev | — | — | `noindex`; chỉ dev/staging |

**Chưa có route** (đã có trong spec, chưa có thiết kế trong prototype): `/ma/$symbol`, `/nganh/$slug` (SEO, F-02/03), `/thanh-toan` (F-06/91), `/bat-dau` (onboarding, D5), `/admin/*` (F-99), bản tin/học viện (F-04/05). Xem `09` §1.

Điều hướng: `components/shell/nav.ts` là nguồn duy nhất (4 nhóm THỊ TRƯỜNG · CƠ HỘI · TRỢ LÝ AI · CỦA BẠN, cộng Cài đặt). `activeNavId()` gán trang cổ phiếu vào "Bàn phân tích". Palette `⌘K` / `/` tìm mã qua server fn `searchSymbols` → `/internal/v1/search` (tiền tố mã trước, rồi tên không dấu; debounce).

## 3. Cấu trúc mã nguồn

```
apps/web/src/
├── routes/                 # file routes, chỉ nối loader → component (mỏng)
├── components/
│   ├── ui.tsx              # primitives: Panel, PageTitle, Pill, Locked, Freshness, Skeleton, EmptyState, ErrorState, Dialog, Tabs, Segmented…
│   ├── TickerLogo.tsx      # logo công ty cạnh mã (ngân hàng, chứng khoán, bảo hiểm); mã không có logo thì không hiện gì. Nền trắng cố định là ngoại lệ có chủ đích của quy ước màu
│   ├── charts/             # CandleChart, IndexChart, RRGChart, MultiLineChart, RadarScore, FlowBars (SVG thuần)
│   └── shell/              # Sidebar, Topbar, CommandPalette, MobileTabBar, Drawer, Footer, Logo, nav.ts
├── features/<màn>/         # trang + logic thuần của từng màn (có test cạnh file)
├── lib/
│   ├── domain.ts           # enum nhãn (doc 10 §1), TIERS, FRESHNESS, SESSIONS, tierAtLeast, sessionAt
│   ├── market/             # ⭐ seam dữ liệu thị trường (§4)
│   ├── market.ts           # LEGACY: import thẳng data/*.json + hàm format cũ
│   ├── workspace.ts        # Zod schema workspace + calculatePortfolio
│   ├── workspace-api.ts    # server fn loadWorkspace / saveWorkspace
│   ├── AppProvider.tsx     # state workspace (server hoặc localStorage demo), đồng bộ tab
│   ├── hm-state.tsx        # state UI toàn app: tier, freshness, session, theme, live quotes, palette
│   ├── allocation.ts, format.ts, theme.ts
├── server/                 # pg.server.ts, auth.server.ts (Better Auth), session.server.ts, admins.ts, admin.server.ts, workspace.ts (đọc/ghi có revision)
└── data/                   # snapshot JSON (§6)
```

Quy ước đang được giữ: route mỏng; logic thuần tách khỏi component để test (`stock-view.ts`, `analytics.ts`, `thesis.ts`, `compare.ts`, `criteria.ts`, `board.ts`); component chỉ dùng CSS variables (không hard-code màu); không `dangerouslySetInnerHTML`.

## 4. Seam dữ liệu thị trường

### 4.1 `MarketSource` (`lib/market/source.ts`)

```ts
interface MarketSource {
  overview(opts?): Promise<View<OverviewView>>
  desk(q: DeskQuery, opts?): Promise<View<Page<StockRow>>>
  radar(q: DeskQuery, opts?): Promise<View<Page<StockRow>>>
  sectorWaves(opts?): Promise<View<SectorWavesView>>
  stock(symbol, opts?): Promise<View<StockView> | null>
  bars(symbol, tf?: '1D' | '1m', opts?): Promise<View<Bar[]>>
  news(q?, opts?): Promise<View<Page<NewsItem>>>
  quotes(symbols, opts?): Promise<View<StockRow[]>>
  symbolSearch(q, limit?): Promise<StockRow[]>
}
export const market: MarketSource = snapshotSource
```

- Mọi kết quả bọc trong `View<T> = { data, meta }`, với `meta = { freshness, asOf, source, missing[] }` (khớp `canonical/meta.schema.json`).
- Khối bị khóa theo gói trả `{ locked: true, need: 'pro' | 'max' }` (`LockedBlock`, `isLocked()`).
- Types ở `lib/market/types.ts` là bản viết tay, đồng bộ với `packages/contracts` bằng `contracts:check` (chưa codegen).

### 4.2 `snapshotSource` (`lib/market/snapshot.ts`)

Đọc `stocks.json`, `sectors.json`, `news.json`, `market.json`, `company.json`, rồi **sinh thêm** dữ liệu còn thiếu một cách tất định (`lib/market/synthetic.ts`, seed theo mã):

| Dữ liệu | Cách có hiện nay | Thay bằng |
|---|---|---|
| Nến ngày 1D (`bars`) | `candlesFor()` dựng quanh giá, pivot, volX | `ohlcv_daily` qua Gateway |
| Nến 1m | Trả rỗng + `missing: ['bars']` | `ohlcv_1m` (chỉ Max) |
| Chuỗi VNINDEX 126 phiên | `pathSeries()` qua các mốc cố định | `ohlcv_daily` của chỉ số |
| Đuôi RRG + lịch sử pha | `rrgTail()`, `tailHistory()` | `sector_waves` |
| Khối ngoại/tự doanh 20 phiên | `flowsFor()` | `flows_daily` |
| BCTC 8 quý | `lib/market/fundamentals.ts` (`fundamentalsFor`), SSI dùng `company.json` | `financial_statements`, `ratios_quarterly` |
| Sparkline chỉ số | `pathSeries()` | `ohlcv_daily` |

`filterRows()` lọc/sắp xếp trên toàn bộ 39 mã **trong bộ nhớ**. Với ~1.600 mã phải chuyển xuống server (Gateway `/desk`).

### 4.3 `MarketContext` (`lib/market/context.ts`)

`loadMarketContext()` = server fn `getMarketContext()` → Gateway `/internal/v1/universe` → `{ rows, sectors, indices, regime, vnindex, meta }` (D5, `13` §1). Hiện dùng cho 2 route: Chiến lược (cần `rows`) và Vĩ mô (`loadMarketContext({ rows: false })`, Gateway bỏ `rows` qua `?rows=0`). Các trang khác dùng loader riêng.
- `rows`: hàng gọn (= `StockRow`) của mã đang niêm yết có nến và có dòng `scores_daily` đã chấm (verdict + stage); khoảng 335 mã trên DB chung ngày 08/11, payload ~140 KB. Mã chưa chấm điểm không có trong `rows`.
- `sectors`: ngành cấp 2 (`symbols.sector_code`), đuôi RRG cắt theo gói. Tổng quan và universe dùng cấp 2 cho mọi gói (taxonomy hiển thị); trần cấp ICB theo gói chỉ áp ở Sóng ngành.
- Khoá theo gói: Free nhận `regime.exposure = 0` kèm `regime.exposureLock`; dòng tiền ngành bị khoá thì bằng 0 kèm `sector.flowLock` ('pro' = không có dòng tiền, 'max' = không có khối ngoại). Trang tiêu thụ phải kiểm tra các dấu này và `meta.missing` (ví dụ `regime`) trước khi in số.
- Cache theo tier ở Gateway 15 giây.

### 4.4 Nơi còn đi vòng qua `MarketSource`

| File | Đọc gì | Việc cần làm |
|---|---|---|
| ~~`lib/market.ts` (legacy)~~ | ~~`stocks.json`, `news.json`, `sectors.json`~~ | Đã xoá cùng test; Tin tức đọc qua `pages.server.ts` |
| ~~`features/board/board.ts`~~ | ~~sổ lệnh giả~~ → xong (WS C): board từ Gateway + hub | — |
| ~~`lib/hm-state.tsx`~~ | ~~giả lập giá live~~ → xong (WS C): `live`, freshness, phiên, ngày đóng cửa từ hub (`lib/live`) | — |
| ~~`components/shell/CommandPalette.tsx`~~ | ~~`market.symbolSearch` từ client~~ | Xong 08/11/2026 (WS-E): server fn `searchSymbols` |

### 4.5 Loader chạy ở đâu (quan trọng khi nối Gateway)

Loader của TanStack Router chạy **ở server khi SSR và ở client khi điều hướng**. Trước 08/11/2026 các loader gọi thẳng `market.*` (không bọc `createServerFn`), nên `snapshotSource` và toàn bộ `src/data/*.json`, **kể cả số của kế hoạch giao dịch**, đều nằm trong bundle client. Từ 08/11/2026 trang cổ phiếu đã đi qua server fn (`getStockPage`, `getBars`); số kế hoạch nằm ở `stock-plans.json` và `plans.server.ts`, và `pnpm build` chạy `check:bundle` để chặn rò vào `dist/client`. Từ WS-E (08/11/2026) kế hoạch lấy từ `scores_daily.plan` qua Gateway, `stock-plans.json`/`plans.server.ts` đã xoá; `check:bundle` vẫn chặn module server-only (`__HM_SERVER_ONLY__`). Các trang chính đọc qua `pages.server.ts`/`market.server.ts`; chỉ trang design-system còn gọi `market.*`. Quy tắc cho phần còn lại:
- mọi lời gọi `market.*` phải đi qua server function (gọi Gateway bằng token nội bộ, đọc tier từ session);
- client không bao giờ import `snapshot.ts` (cần chặn bằng lint hoặc kiểm tra bundle).

## 5. Gói (tier), độ tươi, phiên

| Khái niệm | Hiện trạng | Đích |
|---|---|---|
| Tier | Server quyết định (`sessionTier()`/`currentTier()` trong `server/tier.server.ts`): đọc `app.subscriptions`; không có subscription thì dùng `HM_DEFAULT_TIER` (để trống là `max`, giá trị lạ là `free`). Root loader trả tier cùng workspace; `HmProvider` dùng nó cho hạn mức/khoá ở UI | Server đọc từ subscription → ký vào token nội bộ → Gateway shape |
| Hạn mức | Server: `limits.server.ts` + shaping ở `services/gateway/internal/entitlement`; UI dùng `LIMITS`/`TIERS` để khoá và hiển thị | Đọc từ `packages/contracts/entitlements.yaml` (một nguồn) |
| Chặn số liệu bị khóa | Trang cổ phiếu: server shape theo tier của session (`useTierPage` đã bỏ). Các trang khác khóa bằng `<Locked>` ở UI | Server không gửi số thật (`03` §5.3) |
| Đếm lượt | 5 mã/ngày: `app.usage_counters` metric `desk_views`; AI: metric `ai.questions` (`usage.server.ts`, `ai.server.ts`), theo ngày giờ VN. Khách dùng khóa theo IP (`server/anon.server.ts`). Điểm số Nhật ký đọc thẳng DB cũng theo hạn mức này (`deskVisible`) | Đếm theo IP |
| Freshness | Topbar/`useHm().fresh`: trạng thái từ WS hub (`rt:status` do ingest-rt ghi; Free thấy `delayed15`). Bảng giá dùng `meta.freshness` của `/board` | Gateway trả `meta` thật |
| Phiên | Từ hub (`ingest-rt` tính theo giờ VN + `mkt.trading_calendar`, thiếu lịch thì Thứ 2–6); client dùng `sessionAt()` khi chưa có status | `trading_calendar` |

**Lệch với spec** (cần chốt, xem `12` §2 Q9): Bộ lọc lưu được 1/10/50 trong UI, spec `01` §4.2 ghi Free 0 / Pro 3 / Max 30. Hỏi AI (Free 10 câu/ngày) và Agents (1/5/20) chưa có trong spec và `entitlements.yaml`.

## 6. Dữ liệu tĩnh trong `src/data/`

| File | Nội dung | Ai dùng |
|---|---|---|
| `stocks.json` | 39 mã: giá, stage, verdict, 6 điểm, lead, kế hoạch, analysts, details | `snapshot.ts`, contracts check |
| `sectors.json` | 10 ngành: RS, momentum, pha, điểm, dòng tiền | như trên |
| `news.json` | 16 tin có slug, sắc thái, mã liên quan | như trên |
| `market.json` | `asOf`, chỉ số, regime (85%, ngưỡng phân phối 4), độ rộng, brief | `snapshot.ts` |
| `company.json` | BCTC/cổ đông/sự kiện cho một số mã | `snapshot.ts` |
| `demo-workspace.json` | Workspace mẫu cho khách chưa đăng nhập | `lib/workspace.ts` |
| `ticker-logos.json` | Nguồn logo theo mã: id và commit vnlogos, URL, sha256. File ở `public/assets/ticker-logos/`, giữ nguyên bản. Thêm/bớt mã: sửa cả file này và `lib/ticker-logos.ts`, tự xem ảnh trước; không có script tải tự động | chỉ test (`lib/ticker-logos.test.ts`), không vào bundle |
| `charts/*.json` (39 file, ~400k dòng), `index-chart.json` | Hình học SVG vẽ sẵn của bản cũ | **Đã xoá ngày 07/11/2026** (không còn được app dùng); `scripts/fixture-methodology-v02.py` giờ chỉ xử lý `stocks.json` |

Snapshot đã khớp phương pháp v0.2 (`10` §12): không còn plan cho stage ngoài 4 stage có plan; regime 85% / ngưỡng 4.

## 7. Tài khoản & workspace

### 7.1 Tài khoản (Better Auth)

- Cấu hình ở `server/auth.server.ts`, mount tại `routes/api/auth/$.ts`, client ở `lib/auth-client.ts`. Bảng Postgres `app.users`, `sessions`, `accounts`, `verifications`, `jwks`, `workspaces`; cột snake_case, id kiểu text (`0002_app_auth.sql`). Role `hm_web` chưa có quyền trên `mkt`.
- Mật khẩu băm scrypt (mặc định Better Auth), 8-72 ký tự. Bắt buộc xác minh email (gửi khi đăng ký và khi đăng nhập), đặt lại mật khẩu qua email thu hồi mọi phiên. Đăng ký trùng email trả 200 với body giống hệt tài khoản mới (chống dò email): `customSyntheticUser` điền `role`, `banned`... vì plugin `admin()` làm hai body khác nhau nếu thiếu. Test so cả body thô cho đăng ký, đăng nhập sai, quên mật khẩu, gửi lại xác minh; đổi email đang tắt. Đăng nhập đúng mật khẩu nhưng chưa xác minh cũng trả 401 `INVALID_EMAIL_OR_PASSWORD` như sai mật khẩu (hook `after`, vẫn gửi lại liên kết), nên đăng ký rồi đăng nhập không phân biệt được email mới với email đã có; câu báo lỗi chung có lời nhắc mở liên kết xác minh. Giới hạn 100 request / 10 giây mỗi IP, bộ đếm trong bộ nhớ (một instance), IP từ `X-Forwarded-For`.
- Cookie phiên do Better Auth đặt (HttpOnly, SameSite, `Secure` khi production). Thao tác tài khoản (đăng nhập, đổi mật khẩu, xoá tài khoản, thu hồi phiên khác) gọi thẳng `/api/auth/*` bằng `authClient`, được kiểm origin và giới hạn tốc độ.
- Token cho Gateway: plugin `jwt()` ký EdDSA (Ed25519), `aud=hm-gateway`, hết hạn 60 giây, payload rỗng; Gateway lấy khoá ở `/api/auth/jwks`. Gói (tier) nằm trong token HS256 nội bộ do web ký, không nằm trong token người dùng.
- Email (Mailpit ở dev) dùng nodemailer qua `SMTP_URL`; gửi nền, không chờ, nên thời gian phản hồi không lộ email nào đã đăng ký.
- Chưa có: 2FA, quản lý thiết bị chi tiết.

### 7.1a Quản trị

- `HM_ADMIN_EMAILS` (phân tách dấu phẩy, không phân biệt hoa thường) quyết định admin. Cột `role` được đồng bộ ở mỗi lần tạo phiên (email đã xác minh và có trong danh sách thì `admin`, ngược lại `user`); `isAdmin` còn kiểm lại danh sách trực tiếp nên gỡ email là mất quyền ngay, còn thêm email phải đăng nhập lại.
- Plugin `admin()` chỉ lộ 5 endpoint qua `hooks.before`: `list-users`, `list-user-sessions`, `ban-user`, `unban-user`, `remove-user`. Mọi `/admin/*` khác trả 403, nên vai trò chỉ đổi qua env. Ban/xoá người có email trong danh sách trả 403 `PROTECTED_ADMIN`; người không phải admin (kể cả khách) trả 403 `NOT_ADMIN`.
- Tier đọc từ `app.subscriptions`/`HM_DEFAULT_TIER`; admin không có nguồn gói riêng.
- Trang `/dashboard/admin`: `getAdminUsers` (server fn GET) trả `null` cho người không phải admin và loader chuyển về `/dashboard`; tìm theo email, 20 mỗi trang, mới nhất trước. Ban, unban, xoá, xem phiên gọi `authClient.admin.*`.
- `BETTER_AUTH_API_KEY` (tuỳ chọn) nạp `dash()` của `@better-auth/infra`; không có schema mới. Server chặn `/dash/execute-adapter` và `/dash/impersonate-user` (403 `DISABLED`). Sự kiện gửi ra `dash.better-auth.com` gồm id, email, tên và IP: xem `apps/web/README.md`.

### 7.2 Workspace (`lib/workspace.ts`) và bảng `app.*` (workstream F, `13` D4)

Shape API vẫn là `Workspace` Zod, nhưng lưu trong các bảng `app.workspace_*` (`0022`):

| Bảng | Nội dung | Trần server |
|---|---|---|
| `app.watchlist_items` | `{symbol, target, note, position}` | 500; theo gói `watchlist.max_symbols` (Free 12) |
| `app.trades` | giao dịch mua/bán, lô 100, phí | 10.000 |
| `app.journal_notes` | ghi chú + trường luận điểm (`invalid`, `entry`, `stop`, `target`, `outcome`, `result`, `lesson`, `events`) | 1.000 |
| `app.workspace_settings` | `name`, `style` (short/medium/long), `capital` | — |
| `app.saved_screens` | bộ lọc đã lưu (`criteria` key→ngưỡng, `notify`) | 50 |
| `app.saved_comparisons` | bộ so sánh 2–4 mã | 20 |

- Mã chỉ kiểm định dạng ở client (`SYMBOL_RE`); `writeWorkspace` kiểm mọi mã (watchlist, trades, journal, comparisons) với `mkt.symbols` qua `MarketReader.known()` và giới hạn watchlist theo gói (`server/limits.server.ts`, khớp `entitlements.yaml`, có test). Lỗi người dùng (`UserError`) hiện nguyên văn, lỗi khác log rồi trả câu chung.
- `superRefine`: trùng id, toàn bộ lịch sử giao dịch hợp lệ. `calculatePortfolio(trades, prices)` định giá theo bản đồ giá; mã chưa có giá giữ theo giá vốn và nằm trong `unpriced`.
- Ghi: `saveWorkspace({data, revision})` → transaction, từ chối khi revision lệch; chỉ xoá/upsert các id thay đổi trong từng bảng. Khách chưa đăng nhập: `localStorage['horsemoon:workspace:v2']`.
- `app.workspaces.data` chỉ còn để migrate một lần blob cũ khi đọc; sau đó ghi `{}`. Shape trả về client không đổi.
- **Đã tách ra bảng**: `alerts` → `app.alert_rules`, `notify` → `app.notify_prefs` (+ `app.notify_channels`), `agents`/`agentRuns` → `app.agents`/`app.agent_runs` (`0004`); watchlist/trades/journal/settings/screens/comparisons → `app.workspace_*` (`0022`). Blob cũ được **chuyển một lần** khi đọc (`server/workspace.ts`, trong một transaction, rồi ghi `data='{}'`; id trùng với người khác thì thêm hậu tố). `lib/workspace.ts` bỏ các khóa legacy khi parse.

**Dữ liệu thị trường của F** đi qua `server/market-reader.server.ts` (`MarketReader`: `quotes`, `search`, `known`, `closes`, `sectors`, `universe`). Mặc định đọc thẳng `mkt.*` bằng role `hm_web` (quyền SELECT từ 0004); `HM_MARKET_SOURCE=gateway` chuyển `quotes`/`search` sang `/internal/v1/quotes`, `/internal/v1/search` của workstream E. Giá trả ra nghìn ₫. Free: snapshot cũ hơn 15 phút, không thì nến 1 phút tại thời điểm −15 phút, không thì giá đóng cửa (freshness `closed`). `universe()` trả hàng có `scores_daily` với trường thiếu là `null` (UI hiện "—", `lib/workspace-market.ts`), `stage` là nhãn tiếng Việt; theo gói: Free không có `regime.exposure` (`exposureLock`), dòng tiền khối ngoại theo ngành chỉ Max (`flowLock`). Cache `universe` 15 s mỗi gói.

### 7.3 Cảnh báo (`/dashboard/alerts`, chuông Topbar, Cài đặt → Thông báo)

- Server fn ở `features/alerts/api.ts` → `server/alerts.server.ts`. Người gọi lấy từ phiên (`server/who.server.ts`), không từ client. Giới hạn: `alerts.max` 3/30/200 (đếm và chèn trong một câu lệnh), kênh theo `alerts.channels`; đối tượng phải có trong `mkt.symbols` (hoặc `mkt.sectors.slug` cho `phase`).
- `services/gateway/cmd/alerter` (role `hm_alerter`, `ALERTER_DATABASE_URL`, `task dev:alerter`): mỗi `HM_ALERTER_POLL` (mặc định 15 s) và khi Redis có `quote:*` thì chạy một lượt. Điều kiện: `above`/`below` theo giá mới nhất (snapshot hôm nay, không thì giá đóng cửa), `vol` theo KL hôm nay / TB20 (không có thì `scores_daily.vol_x`), `score` theo `convergence`, `phase` khi pha `sector_waves` đổi so với phiên trước, `news` khi có tin tác động ≥ 2 sau lần bắn trước, `verdict` (`0026`) khi `scores_daily.verdict` của phiên mới nhất khác phiên liền trước: mỗi lần đổi báo một lần, chỉ tính phiên đóng cửa (15:00) sau lúc tạo rule. `once` → `fired = true`; rule lặp bắn tối đa một lần mỗi ngày (giờ VN) và một lần cho mỗi phiên dữ liệu (`fired_data_date`, `0025`). `above`/`below`/`vol`/`score` không bắn khi dữ liệu cũ hơn phiên đáng lẽ đã có (phiên hôm nay tính từ 18:00, theo `trading_calendar`, thiếu ngày thì thứ 2–6); snapshot ngày nghỉ bị bỏ qua; nội dung tin ghi ngày phiên.
- Mỗi lần bắn ghi `app.alert_deliveries`: `inapp` (chuông, `read_at` khi mở), `email` gửi SMTP (Mailpit ở dev); trong giờ yên lặng (`notify_prefs.quiet_from/to`, giờ VN, hỗ trợ qua đêm) thì `queued` và gửi khi hết giờ yên lặng; `telegram` gửi qua bot (`TELEGRAM_BOT_TOKEN` ở alerter) tới chat đã xác minh trong `app.notify_channels`, cùng luật giờ yên lặng, chưa cấu hình bot hoặc chưa kết nối thì `skipped`, gửi lỗi thì `failed`. Liên kết: web (`startTelegramLink`) lưu mã một lần (30 phút) vào `notify_channels.secret`, trả link `t.me/<bot>?start=<mã>`; alerter nhận `/start <mã>` thì lưu chat id, `/stop` xóa liên kết (`0020` cấp UPDATE/DELETE cho `hm_alerter`). `push` được alerter xếp `queued`; `apps/web/scripts/push-worker.mjs` gửi VAPID tới `app.push_subscriptions` (`0024`), tôn trọng giờ yên lặng, xóa subscription 404/410 và ghi `sent`/`failed`/`skipped`. Zalo/Webhook ghi `skipped` "Kênh chưa hỗ trợ trong MVP". `0010` cấp SELECT `alert_deliveries` cho `hm_alerter`.
- Chuông Topbar: `getInbox()` (20 mục in-app mới nhất + số chưa đọc), hỏi lại mỗi 60 s.

## 8. Hỏi AI, Agents, So sánh

- `features/ai/engine.ts` chạy **ở server** (`13` D3, không LLM): `aiRespond(q, tier, mode, ctx, lang) → AiResponse { intent, tickers, agents, steps, parts, sources, follow, data }`. `ctx` dựng ở `server/ai.server.ts` từ `MarketReader.universe()` (hàng có `scores_daily`), `sector_waves`, `market_regime`, `ratios_quarterly`. Mọi con số trong câu trả lời lấy từ ctx; thiếu dữ liệu thì câu trả lời nói rõ (ví dụ "Chưa có dữ liệu BCTC"), không ước tính. `data` mang các hàng/chỉ số mà `blocks.tsx` render, nên client không cần dữ liệu thị trường.
- Ý định theo quy tắc (`compare`, `fin`, `risk`, `stock`, `market`, `factor`, `help`); mã nhận diện bằng `mkt.symbols`; mã có trong danh mục nhưng chưa có điểm phân tích → báo chưa có dữ liệu.
- Ý định `factor` (`isFactorQuestion`): chỉ số công khai hold-out qua Gateway (`loadPublicPerformance`, nạp ở `aiContext` chỉ cho câu hỏi nhân tố; Gateway lỗi hoặc rỗng → "Chưa có dữ liệu kiểm định nhân tố."). Câu trả lời giống nhau ở mọi gói, có câu "chưa có lợi thế bền vững" khi danh mục thua VNINDEX, ghi chú "Không phải khuyến nghị đầu tư." và nút "Mở Factor Lab" (`target: {page:'factor-lab'}`). Câu có mã cổ phiếu vẫn là ý định `stock`.
- Hạn mức: `ai.questions_per_day` (Free 10) đếm ở `app.usage_counters` (`metric = 'ai.questions'`, ngày theo giờ VN, tăng có điều kiện trong một câu lệnh). Khách dùng khóa theo IP (`server/anon.server.ts`).
- Agents (`server/agents.server.ts`): 7 template (template `factor` "Theo dõi nhân tố", `weekdays@08:20`, hỏi "Kết quả kiểm định nhân tố hôm nay", không cần mã; không có dữ liệu → lượt `failed`; migration `0018`); lịch `weekdays@HH:MM`, `daily@HH:MM`, `on:news`, `on:financials` (`server/schedule.ts`, giờ VN). Worker (`server/agents-worker.server.ts`) chạy trong tiến trình web, khởi động ở lần đọc workspace đầu tiên, mỗi 60 s nhận agent đến hạn bằng `FOR UPDATE SKIP LOCKED`; `HM_AGENTS_WORKER=off` để tắt. Mỗi lượt hỏi engine một câu theo template và lưu `AiResponse` vào `agent_runs.result`; mã của agent không có dữ liệu → lượt `failed`.
- So sánh: `compare.ts` (median P/E ngành, insight) trên `fundamentals.ts` giả lập (workstream E).

## 9. Kiểm thử

| Loại | Lệnh | Hiện có (07/11/2026) |
|---|---|---|
| Unit/integration (Vitest) | `pnpm test` | **10 file, 48 test, đều qua**: `account.server`, `server/workspace`, `lib/workspace`, `lib/market`, `lib/allocation`, `market/fundamentals`, `stocks/stock-view`, `portfolio/analytics`, `journal/thesis`, `hygiene` |
| E2E (Playwright, production build, cổng 4317, DB tạm) | `pnpm test:e2e` | 44 test: `application.spec.ts` (21), `landing.spec.ts` (23) |
| Smoke URL | `pnpm verify` (cần server :3000) | Landing, 3 auth, `/dashboard` + 16 trang dashboard (gồm `ask-ai`, `agents`, `so-sanh`), 39 trang mã, 16 bài tin: 76 route trả 200; thêm 3 URL 404 |
| Contracts | `pnpm contracts:check` | 12 schema, 88 `$ref`, 26 nhãn đối chiếu Go/Python, 65 item fixture hợp lệ |

## 10. Nợ kỹ thuật cần biết trước khi thiết kế backend

1. ~~Loader isomorphic + snapshot trong bundle client~~ — các trang chính đã đi server fn/Gateway (§4.5).
2. ~~Đường legacy `lib/market.ts`~~ — đã xoá; còn validate mã bằng snapshot cho đường offline (§4.4).
3. `MarketContext` vẫn gửi toàn bộ vũ trụ mã cho Chiến lược; Vĩ mô đã dùng `rows=0` (§4.3).
4. Hạn mức đã gom ở `limits.server.ts` + `entitlements.yaml`; Bộ lọc còn lệch spec F-41 (entitlements 0/3/30 so với spec 1/10/50).
5. Tier đọc `app.subscriptions`/`HM_DEFAULT_TIER`; trang cổ phiếu tải 2 lần cho gói trả phí (§5).
6. ~~Workspace blob~~ — đã tách thành các bảng `app.workspace_*` (`0022`); blob cũ chỉ còn để migrate một lần (§7.2).
7. `MarketSource` vẫn thiếu `regime`, `newsArticle`, `macro`; OpenAPI đã có các route này và các trang chính dùng `pages.server.ts`.
8. ~~`packages/contracts/model-params.yaml` chưa có~~ — đã có và analytics đọc runtime qua `model_params.py`.
9. ~~`charts/*.json`, `index-chart.json` không còn dùng; `drizzle-orm`, `openai` khai báo nhưng không import.~~ Đã xoá/gỡ ngày 07/11/2026.
10. ~~`verify.mjs` thiếu 3 route AI~~ (đã thêm ngày 07/11/2026); `apps/web/README.md` còn mô tả các scene 3D cũ (đã sửa cùng đợt cập nhật docs này).
