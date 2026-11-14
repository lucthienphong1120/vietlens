# 07 · UI/UX Design Prompts for Artifacts

> **Status (updated 07/11/2026):** Main Prompt and Follow-ups **A, B, C are done** and the result is ported to `apps/web/` ([`prototype/HorseMoon.jsx`](../prototype/HorseMoon.jsx) now has every dashboard screen, plus an AI assistant group — Hỏi AI, Agents, So sánh mã — designed outside these prompts). **D (public site, auth, payments) and E (admin) are still to run**; they block Phase 3 and `/admin`, not the architecture work. Tracking: [09-ui-ux-handoff.md](09-ui-ux-handoff.md) §1.
>
> Landing pricing was switched to VND during the port. When running D, skip its landing section (decision D4) and reuse the shipped landing.

How to use:
1. Paste the **Main Prompt** into a new conversation. It produces the design system, the app shell, and 4 core screens.
2. In the **same conversation**, send **Follow-up Prompts A → E** one at a time to add the remaining screen groups. Splitting the work keeps each artifact generation short enough to stay detailed.
3. Once you're happy with an artifact, port it back into `apps/web/` using the real components (`components/ui.tsx`, Tailwind v4 tokens).

> The prompts are written in English, but the **app's UI copy stays in Vietnamese** (target users are Vietnamese investors). Quoted Vietnamese strings below are the exact on-screen copy to use.

---

## MAIN PROMPT

```
You are a Senior Product Designer and Front-end Engineer who specializes in financial terminals.
Design the complete UI/UX for HORSEMOON, a Vietnamese stock-market analysis platform,
and output ONE React artifact (single file, Tailwind, lucide-react) where every screen is clickable.

## 1. Product
Horsemoon helps Vietnamese retail investors follow one chain: "Sector wave → Leading stock → Entry point → Discipline".
- See which sectors are entering a wave (Relative Rotation Graph with 4 phases:
  "Khởi sóng" (Improving) / "Sóng mạnh" (Leading) / "Cuối sóng" (Weakening) / "Ngoài sóng" (Lagging)).
- Analysis Desk ("Bàn phân tích"): each stock is scored 0–100 by 6 independent "analysts" — Technical, Fundamental & Valuation,
  Money Flow, Macro/Sector, News, Risk. An "Investment Intelligence Lead" combines them into a Convergence Score and a Verdict:
  "Mua sớm" (Early buy) / "Chờ điểm mua" (Wait for entry) / "Chờ nhịp chỉnh" (Wait for pullback) / "Quan sát" (Watch) / "Đứng ngoài" (Stay out).
- Early-Entry Radar ("Radar mua sớm"): scans ~1,600 tickers and ranks them by Early Score (distance to pivot, relative volume, RS, sector phase).
- Index Strategy ("Chiến lược chỉ số"): Market Regime ("Uptrend xác nhận" / "Uptrend chịu áp lực" / "Điều chỉnh" / "Downtrend")
  → recommended equity exposure → capital allocation plan.
- Per-stock trade plan: buy zone, stop loss, target 1/2, R:R ratio, suggested position size.
- Personal workspace: Watchlist, Portfolio (cost basis, P&L), Thesis Journal, Signal Alerts (Email/Telegram/Push/Zalo).
- NO order placement and NO custody of funds. It is an analysis tool; every screen shows a small disclaimer
  "Không phải khuyến nghị đầu tư" (Not investment advice).

Users: beginners who want a method (check the market after work), swing traders tracking 30–100 tickers, semi-professional investors.
Desired feel: calm, disciplined, fast to scan, trustworthy — an "editorial terminal", not a flashing casino.

## 2. Design system (MANDATORY — this is the live brand)
Dark theme, absolutely square corners (border-radius: 0 on everything: cards, buttons, inputs, badges).
Colors:
  --background/ink #07110d · --sidebar #09150f · --panel #102019 · --panel-2/muted #14271f · --accent #1a3126 · --popover #12231b
  --foreground #eff5e9 · --muted-foreground #9bab9d · --subtle #82958a
  --line/border #ebf4e71f (1px hairline) · --input #ebf4e72e
  --lime #d4f45a (primary, price up, positive) · --lime-soft #a9c454 (eyebrows) · --coral #ff7355 (price down, negative, destructive)
  --gold #f6c76d (warning/waiting) · --mint #8fe8bd · --sky #b9c9ff (neutral/info)
  Chart palette: lime, mint, coral, gold, sky.
Typography:
  Headings: "Space Grotesk", weight 500, strong negative letter-spacing (-0.04em to -0.075em), large editorial headlines.
  Body: "Be Vietnam Pro" (full Vietnamese diacritics support).
  Numbers, tickers, labels: "IBM Plex Mono". Eyebrows like `01 / SECTOR ROTATION`: mono 10px, uppercase, tracking 0.17em, lime-soft.
  Numbers in tables use tabular-nums and are right-aligned.
Signature components:
  - Panel: panel background, 1px line border, eyebrow + title; "panel-glow" variant (lime/25 border + very subtle lime glow)
    for the single most important block on each page.
  - PageTitle: mono eyebrow → large Space Grotesk headline (one short sentence with personality,
    e.g. "Thấy con sóng trước đám đông.") → muted description.
  - Primary button: lime background, ink text, mono 12px. Secondary button: line border, hover lime/10 background with lime text.
  - Badge/pill: mono 10–11px, hairline border, semantic color.
  - 0–100 score bar: 10 small squares filled lime (≥70) / gold (45–69) / coral (<45).
  - No heavy shadows, no loud gradients, no emoji in the UI.

## 3. Data & language conventions
- All UI copy in Vietnamese with full diacritics; calm, concise tone that always explains "why".
- Prices in thousands of VND with 2 decimals (e.g. 34.85); money as 1.250.000.000 ₫ or "742 tỷ";
  signed percentages (+4.18% lime / −0.21% coral).
- Exchanges: HOSE, HNX, UPCOM. Basket: VN30. Sessions: 09:00–11:30, 13:00–14:30, ATC 14:30–14:45.
- Realistic mock tickers: SSI, FPT, HPG, VCB, TCB, MWG, DGC, DCM, KBC, NLG, VHM, PNJ, GAS, PVS, HAH, HSG, NKG, DGW, STB, VCI…
  10 sectors: "Chứng khoán", "Công nghệ & Viễn thông", "Thép & Vật liệu", "Hóa chất & Phân bón", "Khu công nghiệp", "Ngân hàng",
  "Cảng biển & Logistics", "Bán lẻ & Tiêu dùng", "Bất động sản", "Dầu khí".
  SSI example: price 34.85 (+4.18%), "Sóng mạnh", stage "Vừa breakout", convergence 90, verdict "Mua sớm", Early 91, pivot 33.19,
  volume 1.81× 20-day avg, buy zone 33.19–34.85, stop 32.23 (−7.5%), targets 41.39 (+21.7%) / 45.31 (+33.2%),
  R:R 1:2.50, position size 13% of capital.
- No external API calls; all data is mocked inside the file.

## 4. Two app-wide states (design these explicitly)
A. SUBSCRIPTION TIER: a demo Free / Pro / Max switch in the top bar so viewers can see the differences.
   - Free: quotes delayed 15 minutes; full Analysis Desk detail only for VN30; Radar top 10 refreshed end-of-day;
     trade plan locked; detailed analyst points locked; RRG without tails; 3 alerts, email only.
   - Pro: real-time, all tickers, Radar every 15 minutes, trade plans, 30 alerts + Telegram/Push.
   - Max: Radar every 60 seconds, RRG with 12-week tails, backtesting, 200 alerts + Zalo/Webhook, 1-minute intraday.
   Design a "Locked" component: blurred content (NEVER render real numbers — replace with ••.••), light overlay,
   eyebrow "GÓI PRO", one concrete benefit sentence, and a "Nâng cấp Pro" button. Non-intrusive: no auto-opening popups.
B. DATA FRESHNESS: a badge in the top bar and on individual panels:
   ● "Realtime" (lime, glowing dot) · ◐ "Trễ 2 phút" (gold) · ○ "Dữ liệu đóng cửa 06/11" (subtle) · ✕ "Nguồn đang bảo trì" (coral).
   When one block is missing data: skeleton + "Chưa tải được tin tức · Thử lại" — the page never breaks.
   Also show market session state: "Đang giao dịch · Phiên chiều", "Nghỉ trưa", "Đã đóng cửa".

## 5. App shell
- Left sidebar 232px (sidebar background), "Horsemoon" logo (glowing lime dot + Space Grotesk wordmark),
  navigation groups with mono headings:
  THỊ TRƯỜNG: Tổng quan · Chiến lược chỉ số · Sóng ngành · Vĩ mô
  CƠ HỘI: Bàn phân tích · Radar mua sớm · Bộ lọc · Bảng giá
  CỦA BẠN: Watchlist · Danh mục · Nhật ký luận điểm · Cảnh báo
  bottom: Cài đặt, and a current-plan card (e.g. "Gói Free · Nâng cấp").
  Active item: sidebar-accent background (#d4f45a17), lime text.
- Sticky top bar: breadcrumb/title, ticker search (⌘K opens a command palette: search by ticker or accent-insensitive name,
  jump to pages), freshness badge + session state, Free/Pro/Max demo switch, notification bell (with count), avatar.
- Mobile (<768px): sidebar becomes a 5-item bottom tab bar (Tổng quan, Sóng ngành, Radar, Watchlist, Thêm) + drawer.
- Small footer: disclaimer + "Dữ liệu cập nhật lúc 14:46:03".

## 6. Screens in this pass (fully designed; each screen has a clear visual hierarchy with exactly one panel-glow block)
1) OVERVIEW — "Tổng quan" (/dashboard)
   - PageTitle: "Thứ Sáu, 07 tháng 11 · Phiên chiều" / "Chào Minh, bắt nhịp nhé." / one-sentence market summary.
   - Row of 4 index cards: VNINDEX, VN30, HNX, UPCOM (value, %, traded value, sparkline).
   - Panel-glow "Chế độ thị trường" (Market Regime): large state, recommended exposure 80% (progress bar), 3 reason bullets
     (breadth 62% of stocks above MA50, 2 distribution days in 25 sessions, foreign net buying 3 of 5 sessions).
   - 6-month VNINDEX chart with a "Follow-through day 21/10" marker.
   - Heatmap of the 10 sectors (color by score, phase label); click → Sector Waves.
   - "Cơ hội có kế hoạch hôm nay" (today's planned opportunities): 5 tickers as tabs, each with verdict, convergence score,
     buy zone (Locked on Free).
   - Market breadth (advancers/decliners/unchanged, ceiling/floor) and foreign & proprietary net flows (bar chart by sector).
   - "Market Brief 08:15" (4 points) + 4 high-impact news items.
2) SECTOR WAVES — "Sóng ngành" (/dashboard/song-nganh)
   - Panel-glow: SVG Relative Rotation Graph with RS-Ratio (x) and RS-Momentum (y) centered on 100,
     4 lightly tinted quadrants with mono labels (KHỞI SÓNG gold, SÓNG MẠNH lime, CUỐI SÓNG sky, NGOÀI SÓNG coral),
     each sector as a dot + label (avoid label overlap), with trailing TAILS for previous weeks (fading opacity), rotating clockwise.
     Controls: ICB level (1/2/3), tail length (0/4/12 weeks, gated by tier), a replay button for the rotation animation.
   - Sector ranking table: phase, score, week-over-week Δ, sector turnover share of market.
   - Drill-down on selection: sector index, leading stocks (table), 12-week phase history (color strip).
3) ANALYSIS DESK — "Bàn phân tích" (/dashboard/ban-phan-tich)
   - Collapsible explainer "Bảy vai trò phân tích" (6 analysts + Lead, one-line description each).
   - Filters: ticker search, sector, stage ("Khởi sóng sớm", "Sát điểm mua", "Vừa breakout", "Đã chạy xa", "Đi ngang", "Suy yếu",
     "Xu hướng giảm"), verdict, minimum Early Score (slider), sort; removable filter chips; save filter (Pro).
   - Dense but breathable table: ticker + exchange, sector, price, %, stage, verdict (colored pill), convergence, Early,
     6-cell mini heat strip for the 6 analysts, ☆ add-to-watchlist. Sticky header, pagination "1–50 / 1.612 mã".
     On Free: rows outside VN30 are Locked as a group.
4) STOCK DETAIL — "Chi tiết mã" (/dashboard/co-phieu/SSI)
   - Header: large ticker, name, exchange, sector, sector-phase pill, stage, VN30 tag; large price + % + freshness badge;
     buttons ☆ Watchlist, 🔔 Set alert, + Log trade.
   - Panel-glow "Investment Intelligence Lead": large verdict, summary sentence, 6-axis radar chart with the convergence score
     in the center, 5 thesis points, disagreements between analysts (if any).
   - Trade plan: 6 tiles (Vùng mua, Dừng lỗ, Mục tiêu 1, Mục tiêu 2, R:R, Tỷ trọng gợi ý) + guidance sentence +
     "Luận điểm sai nếu…" (thesis invalidated if…). Locked on Free.
   - SVG candlestick chart: OHLC + volume, MA20 (lime), MA50 (sky), pivot line (gold, dashed), lightly shaded buy zone,
     stop-loss marker; ranges 3M/6M/1Y/5Y; RSI/MACD sub-indicators as tabs.
   - Grid of 6 analyst cards: role name, score + 10-cell bar, summary sentence, 4–5 data-backed points (details Locked on Free).
   - Tabs: Financials (revenue/net profit for 8 quarters as columns, P/E, P/B, ROE, EPS growth),
     Foreign & proprietary flows (20 sessions), Major shareholders, Corporate actions.
   - Related news (sentiment + impact level) and Peer comparison within the sector.

## 7. Quality requirements
- Terminal-level information density with breathing room: 12-column grid, 12px gaps, 16–24px panel padding.
- All numbers right-aligned, mono, tabular. Consistent up/down colors. Never convey meaning by color alone —
  always pair with a +/− sign or label.
- Complete states: loading (skeleton), empty (minimal line-art illustration + action), error, tier-locked, delayed data.
- Accessibility: WCAG AA contrast, 2px lime focus ring, full keyboard navigation, aria-labels on charts
  (with a visually hidden summary table).
- Subtle hover/interaction (150ms); gentle flash on value change (lime/coral background for 400ms) for real-time prices
  simulated with setInterval.
- Responsive at 1440 / 1024 / 390px.
- Do not copy the UI of TradingView, FireAnt, Vietstock or any other product; Horsemoon has its own style.

## 8. Output
- A single React artifact with internal navigation state (no router needed); mock data at the top of the file, grouped by domain.
- Clearly separated components: AppShell, Sidebar, Topbar, CommandPalette, Panel, PageTitle, Pill, ScoreBar, Locked, Freshness,
  StockTable, RRGChart, CandleChart, RadarScore, PlanGrid, AnalystCard… so they can later move into the real codebase.
- Include a hidden "Design System" page (opened from the avatar menu) showing: color palette, type scale, buttons, inputs,
  pills, panels, ScoreBar, Locked, Freshness, and empty/error/loading states.
```

---

## FOLLOW-UP PROMPT A · Opportunities

```
Continue in the same artifact, keeping the existing design system and components. Add these screens:

1) EARLY-ENTRY RADAR — "Radar mua sớm" (/dashboard/radar): its own page; do not reuse the Analysis Desk table.
   - Header: "Đón sóng từ lúc bắt đầu." + refresh-cadence badge by tier (Free: end-of-day 15:05 · Pro: 15 minutes ·
     Max: 60 seconds, with a countdown).
   - Quick filter chips: Improving/Leading sectors, Near pivot (≤3%), Volume ≥1.5×, RS ≥80, Liquidity >10 tỷ.
   - Card grid: ticker, name, sector-phase pill, large Early Score + progress ring, 3 metrics (distance to pivot, volume/20-day avg, RS),
     30-session mini chart with pivot line, stage, verdict, button "Đặt cảnh báo khi vượt pivot" (alert on pivot breakout).
   - Table/Card view toggle. Tickers that entered the radar today get a "MỚI" (NEW) tag. Free sees only the top 10 + a Locked block for the rest.
2) SCREENER — "Bộ lọc" (/dashboard/bo-loc): a condition builder with "Indicator · Operator · Value" rows
   (e.g. RSI14 > 50, Price > MA50, EPS YoY > 20%, 5-session foreign net buying > 0), AND/OR groups, live-updating results,
   save/name filters, built-in presets ("Breakout chuẩn", "Tăng trưởng giá hợp lý", "Dòng tiền ngoại"). Saved-filter limit by tier.
3) PRICE BOARD — "Bảng giá" (/dashboard/bang-gia): real-time board with tabs (My watchlist, VN30, by sector).
   Price colors follow Horsemoon conventions (do not use the purple/blue of traditional Vietnamese price boards):
   ceiling = sky, floor = deep coral, reference = gold, up = lime, down = coral.
   Columns: Ticker, Ceiling, Reference, Floor, 3 bid levels (price/volume), Match (price, volume, %), 3 ask levels,
   Total volume, Foreign buy/sell.
   Changed cells flash for 400ms. High density, mono 12px. Free: whole page Locked with a blurred preview.
```

## FOLLOW-UP PROMPT B · Market

```
Continue in the same artifact. Add:

1) INDEX STRATEGY — "Chiến lược chỉ số" (/dashboard/chien-luoc)
   - Horizontal "Market Regime" strip: the 4 states as a stepper, the current state highlighted, start date + number of sessions.
   - 3 KPIs: recommended equity exposure, risk per trade (% of NAV), maximum number of positions.
   - 60-session regime history under the VNINDEX chart (color strip by state).
   - "Hồ sơ chiến lược" (strategy profile) form: capital (VND), risk appetite, risk per trade %, style (short/medium term).
   - Panel-glow result: suggested allocation table (tickers from the Analysis Desk, stop %, value, % of NAV),
     total deployment vs. the regime cap, and the explained formula "Quy mô = Vốn × R% ÷ SL%" (size = capital × risk% ÷ stop%).
   - Playbook for the 4 regimes (do / don't). Free: sees the regime; the capital-based calculation is Locked.
2) MACRO — "Vĩ mô" (/dashboard/vi-mo): cards for overnight interbank rate, USD/VND, CPI YoY, quarterly GDP, credit growth, PMI;
   each with a 12-period sparkline + source + last-updated date; a "Tác động tới ngành" (sector impact) table
   (e.g. rates ↓ → Real estate, Securities positive).
3) NEWS — "Tin tức" (/dashboard/tin-tuc) + NEWS DETAIL: filterable list (ticker, sector, sentiment, impact level, source);
   news cards with sentiment pills ("Tích cực"/"Trung lập"/"Tiêu cực") and impact level ("Cao"/"TB"/"Thấp"), related tickers as chips.
   Detail page: summary written by Horsemoon + "Vì sao quan trọng" (why it matters) + affected tickers +
   "Đọc bài gốc tại CafeF ↗" button (never republish the full original article).
   Free: news delayed 1 hour, clearly labeled.
```

## FOLLOW-UP PROMPT C · Personal workspace

```
Continue in the same artifact. Add:

1) WATCHLIST: multiple lists (tabs + create button), table with real-time price, %, verdict, distance to buy zone,
   inline notes, drag-and-drop ordering, set-alert button. Empty state suggests "Thêm 3 mã từ Radar".
   Free: limited to 12 tickers (quota bar).
2) PORTFOLIO — "Danh mục": 4 KPIs (NAV, unrealized P&L, realized P&L, cash); portfolio performance line vs. VNINDEX;
   allocation by sector (donut or horizontal bars); positions table (quantity, average cost including fees, current price, P&L,
   % of NAV, distance to stop loss); "Risk Manager" panel with warnings (position > 20% of NAV, ticker below stop, sector in
   "Cuối sóng"); trade history + trade-entry form in a drawer (buy/sell, date, price in thousands VND, quantity, fees); CSV import.
3) THESIS JOURNAL — "Nhật ký luận điểm": timeline of notes linked to tickers, emotion tags ("Tự tin"/"Do dự"/"FOMO"/"Sợ hãi"),
   thesis status ("Đang đúng"/"Đã sai"/"Đã chốt"), writing form with guided prompts
   ("Vì sao mua? Điều gì sẽ làm luận điểm sai? Kế hoạch thoát?" — why buy, what invalidates it, exit plan).
4) ALERTS — "Cảnh báo": rule list (ticker, condition, channels, on/off toggle), 3-step creation wizard
   (Pick ticker → Pick condition: pivot breakout + volume ≥1.5× / enters buy zone / breaks stop loss / sector changes phase /
   high-impact news → Pick channels: Email, Telegram, Web Push, Zalo OA, Webhook; gated by tier), tier quota,
   delivery history (time, ticker, signal, channel, status "Đã gửi · 0.8s").
   Also add a notification-bell dropdown in the top bar showing the 5 latest signals.
5) PERFORMANCE REPORT (Pro): win rate, average R, number of stop-loss violations, P&L distribution in R, breakdown by sector.
```

## FOLLOW-UP PROMPT D · Public site, Auth, Payments

> The artifact already has the final landing (decision D4 in `09-ui-ux-handoff.md` §7). When running this prompt, skip item 1 and only fix pricing in item 2 to VND.

```
Continue in the same artifact (add a "Public website" mode switchable from a menu). Add:

1) LANDING: large editorial hero ("Thấy con sóng trước đám đông.") with an abstract signal-orbit visual (gently animated SVG,
   tickers FPT, VCB, HPG, SSI orbiting a lime core), scrolling price ticker, Problem → How it works in 4 steps
   (Sóng ngành → Mã dẫn dắt → Điểm mua → Kỷ luật), mini Analysis Desk demo, Sector Waves, Benefits, Pricing, FAQ, CTA, footer.
   Numbered eyebrows "01 / …".
2) PRICING: Monthly / Yearly (−20%) toggle, 4 cards: Free 0₫, Pro 249.000₫ ("Phổ biến nhất", lime border),
   Max 699.000₫, Team "Liên hệ · từ 2.990.000₫/5 ghế"; note "Giá chưa gồm VAT"; detailed comparison table below
   (sticky header, ✓/— marks, grouped by: Market, Opportunities, Alerts, Personal workspace, Support).
3) PUBLIC TICKER PAGE (SEO) /ma/HPG: end-of-day price, sector, phase, verdict summary, the 6 scores partially blurred, sign-up CTA.
4) AUTH: Sign in, Sign up (full name, email, password, accept terms), Forgot password; Google button; 3-step onboarding after
   sign-up (choose investing style, pick 3 sectors of interest, add the first tickers to a watchlist).
5) CHECKOUT: choose plan + billing cycle, coupon code, payment method (VietQR bank transfer, VNPay, MoMo);
   VietQR screen with a mock QR code, amount, transfer memo, 15-minute timer, status "Đang chờ xác nhận…" → "Đã kích hoạt Pro";
   e-invoice (optional tax code).
6) SETTINGS — "Cài đặt": profile, current plan + renewal date + payment history, Telegram/Zalo linking, notifications,
   security (change password, 2FA, signed-in devices), account deletion (per Vietnam Decree 13/2023 on personal data).
```

## FOLLOW-UP PROMPT E · Operations admin

```
Continue in the same artifact. Add an ADMIN area (visible only when "Admin mode" is enabled from the avatar menu), using the
same design system at higher density:
1) DATA GATEWAY HEALTH: KPIs (L2+L3 cache hit rate, quote staleness p99, WebSocket connections, nightly ETL finished at…);
   provider table (DNSE, SSI FastConnect, VCI, KBS, CafeF RSS) with circuit-breaker state CLOSED/HALF-OPEN/OPEN,
   p95, error rate, load, role (primary/secondary/fallback), Pin source / Disable source buttons;
   a 7-step "fallback ladder" diagram highlighting the step currently serving; a "DNSE disconnected" incident-simulation button
   that switches the app-wide freshness badge to "Trễ".
2) INGESTION RUNS: Gantt-style timeline of nightly jobs (02:00 → 06:00), status, row counts, errors; re-run button.
3) DATA QUALITY: price mismatches between 2 sources, tickers with missing data, schema drift.
4) USERS & PLANS: user table, plan, payment status, MRR, churn, Free→Pro conversion (small charts).
5) MARKET BRIEF REVIEW: auto-generated draft, editing, "Duyệt & gửi 08:15" (approve & send at 08:15) button.
```
