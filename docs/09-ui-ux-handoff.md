# 09 · UI/UX Handoff: từ prototype sang `apps/web/`

> Phiên bản: v0.2 · 07/11/2026 · **Port đã xong toàn bộ dashboard.** Phần còn lại là các màn chưa có thiết kế (Prompt D, E). Hiện trạng code: [11-web-as-built.md](11-web-as-built.md).
> Nguồn thiết kế: [`prototype/HorseMoon.jsx`](../prototype/HorseMoon.jsx) (artifact sinh từ `07-artifacts-design-prompt.md`, Main Prompt).
> Chạy xem: `.claude/launch.json` → cấu hình `horsemoon-artifact` (Vite, cổng 5179).

**Vai trò của từng nguồn:**

| Nguồn | Vai trò | Ghi chú |
|---|---|---|
| `prototype/HorseMoon.jsx` | **Bản thiết kế chuẩn** (source of truth về bố cục, trạng thái, copy) | Single-file, mock data, không có router thật. Không deploy, không phát triển tiếp trong file này |
| `apps/web/` | **Code sản phẩm** | Port từng màn từ prototype vào đây bằng component thật (`components/ui.tsx`, Tailwind v4, `theme.css`) |
| `prototype/index.html` | Phác thảo cũ: Admin Data Gateway + khóa theo gói | Chỉ tham khảo cho `/admin` (chưa có trong `HorseMoon.jsx`) |
| `01-product-spec.md` §4 | **Source of truth về gói và hạn mức** | Khi prototype và spec lệch nhau thì theo spec (xem §6) |
| `10-analytics-methodology.md` | Source of truth về nhãn domain và công thức | Prototype và `src/data/*.json` đã dùng đúng bộ nhãn này |

## 1. Trạng thái theo màn hình

Ký hiệu: ✅ đã thiết kế và đã port · ⬜ chưa có thiết kế. Cột "Dữ liệu" cho biết màn đang đọc gì (chi tiết `11` §2): **S** snapshot qua `MarketSource`, **F** fixture riêng của feature, **W** workspace.

| Màn | Route trong `apps/web/` | F-xx | Thiết kế | Port | Dữ liệu | Còn lại (phần UI) |
|---|---|---|---|---|---|---|
| Landing (hero bầu trời canvas, chuyện phương pháp 4 chương ghim khi cuộn, tính năng, persona, pricing VND, FAQ, màn kết) | `/` | F-01, F-06 | ✅ | ✅ (D4: thay toàn bộ) | S + nội dung tĩnh | Giá đọc từ server |
| Tổng quan (Regime · VNINDEX 6T · Heatmap · Độ rộng · Cơ hội · Khối ngoại/tự doanh · Brief · Tin) | `/dashboard` | F-10, F-11 | ✅ | ✅ | S | — |
| Chiến lược chỉ số | `/dashboard/chien-luoc` | F-12 | ✅ (Prompt B) | ✅ | S | — |
| Sóng ngành (RRG có đuôi) | `/dashboard/song-nganh` | F-20, F-21 | ✅ | ✅ | S | Chọn cấp ICB khi có dữ liệu cấp 2–3 |
| Vĩ mô | `/dashboard/vi-mo` | F-61 | ✅ (Prompt B) | ✅ | **F** | — |
| Tin tức (danh sách + chi tiết) | `/dashboard/tin-tuc`, `/$slug` | F-60 | Giữ bố cục cũ, áp style mới | ✅ | legacy `lib/market.ts` | — |
| Bàn phân tích | `/dashboard/ban-phan-tich` | F-30, F-31 | ✅ | ✅ | S | Preset trọng số (F-31) |
| Radar mua sớm (+ scatter) | `/dashboard/radar` | F-40 | ✅ (Prompt A) | ✅ | S | — |
| Bộ lọc | `/dashboard/bo-loc` | F-41 | ✅ (Prompt A) | ✅ | S + W | — |
| Bảng giá | `/dashboard/bang-gia` | F-52 | ✅ (Prompt A) | ✅ | S + sổ lệnh giả | — |
| Chi tiết mã + `AlertDialog`, `TradeLogDialog` | `/dashboard/co-phieu/$symbol` | F-50 | ✅ | ✅ | S | — |
| Hỏi AI | `/dashboard/hoi-ai` | F-35 | ✅ (thiết kế riêng) | ✅ | S + engine kịch bản | — |
| Agents | `/dashboard/agents` | F-36 | ✅ (thiết kế riêng) | ✅ | S + W | — |
| So sánh mã | `/dashboard/so-sanh` | F-51 | ✅ (thiết kế riêng) | ✅ | S + W + BCTC giả lập | — |
| Watchlist | `/dashboard/watchlist` | F-70 | ✅ | ✅ | W + S | Nhiều danh sách |
| Danh mục | `/dashboard/danh-muc` | F-71, F-74 | ✅ (Prompt C) | ✅ | W + S | Nhập CSV |
| Nhật ký luận điểm | `/dashboard/nhat-ky` | F-72 | ✅ (Prompt C) | ✅ | W + S | — |
| Cảnh báo | `/dashboard/canh-bao` | F-42 | ✅ (Prompt C) | ✅ | W + **F** lịch sử gửi | — |
| Cài đặt (hồ sơ, bảo mật, thông báo, dữ liệu) | `/dashboard/cai-dat` | F-90, F-91 | ✅ (Prompt C) | ✅ | W + tài khoản | Gói/hoá đơn, 2FA (cần backend) |
| Design System | `/dashboard/design-system` | — | ✅ | ✅ (chỉ dev/staging) | — | — |
| Command palette, mobile tab bar, drawer | toàn app | — | ✅ | ✅ | S (client) | Tìm mã phía server |
| Đăng nhập / Đăng ký / Quên mật khẩu | `/dang-nhap`, `/dang-ky`, `/quen-mat-khau` | F-90 | ⬜ (Prompt D mục 4) | Bản cũ, áp style mới | tài khoản | Thiết kế lại; Google; quên mật khẩu thật |
| Onboarding 3 bước | `/bat-dau` | F-90 | ⬜ (Prompt D) | — | — | Toàn bộ |
| Trang mã / ngành công khai (SEO) | `/ma/$symbol`, `/nganh/$slug` | F-02, F-03 | ⬜ (Prompt D) | — | — | Toàn bộ |
| Thanh toán + kết quả | `/thanh-toan` | F-06, F-91 | ⬜ (Prompt D) | — | — | Toàn bộ |
| Admin console | `/admin/*` | F-99 | ⬜ (Prompt E; bản phác `prototype/index.html`) | — | — | Toàn bộ |
| 404 / lỗi toàn trang | — | — | Style mới | ✅ `NotFound`, `errorComponent` | — | — |

**Kết luận:** UI không còn chặn việc kiến trúc. Prompt D chặn Phase 3 (thanh toán, SEO, onboarding); Prompt E chặn `/admin`.

## 2. Trạng thái toàn app (bắt buộc hỗ trợ ở mọi màn)

### 2.1 Gói (tier)
- Prototype có công tắc demo Free/Pro/Max ở top bar. Trong sản phẩm: **chỉ bật ở dev/staging** (cờ `VITE_HM_DEMO_TIER_SWITCH`, `components/dev/TierSwitch.tsx`), production lấy tier từ subscription. **Hiện trạng:** chưa có subscription nên production luôn là Free (`11` §5).
- `<Locked plan benefit variant>`: làm mờ, thay số bằng `••.••`, eyebrow "GÓI PRO", một câu lợi ích, nút "Nâng cấp Pro". **Không** tự bật popup.
- Server không gửi số thật cho phần bị khóa (`{ locked: true }`, xem `03-data-gateway.md` §5.3). Component chỉ hiển thị.

### 2.2 Độ tươi dữ liệu (`Freshness`) và phiên giao dịch (`SessionState`)

| Trạng thái (`meta.freshness`) | Hiển thị | Màu |
|---|---|---|
| `realtime` | ● Realtime (chấm phát sáng) | lime |
| `delayed` | ◐ Trễ N phút | gold |
| `delayed15` | ◐ Trễ 15 phút (Free trong phiên) | gold |
| `closed` | ○ Dữ liệu đóng cửa dd/mm | subtle |
| `down` | ✕ Nguồn đang bảo trì + banner coral dưới top bar | coral |

Phiên: "Đang giao dịch · Phiên sáng/chiều", "Nghỉ trưa", "ATC", "Đã đóng cửa". Tính từ `trading_calendar` + giờ VN, **không ghi cứng**.

Quy tắc: Free trong phiên luôn hiển thị `delayed15` dù nguồn đang realtime. Gateway trả `meta` theo `03-data-gateway.md` §4.4.

### 2.3 Trạng thái cục bộ của từng khối
`Skeleton`/`SkeletonBlock` khi tải · `ErrorState` ("Chưa tải được … · Thử lại") khi khối nằm trong `meta.missing` · `EmptyState` (có line-art + hành động) khi không có dữ liệu. Trang **không bao giờ vỡ** vì một khối lỗi.

### 2.4 Giao diện sáng/tối
- **Đã làm (07/11):** token sáng nằm trong `apps/web/src/styles/hm.css` (`[data-theme='light']`), bật mặc định, tắt bằng `VITE_HM_LIGHT_THEME=0`. Lịch sử quyết định (D3): khai báo token sáng ngay từ S1 để component không hard-code màu, nhưng **ẩn nút chuyển theme** (cờ `HM_LIGHT_THEME`) cho tới khi port xong 6 màn chính và có Playwright cho cả hai theme. Khi bật: lưu `localStorage['hm-theme']`, mặc định `dark`, đồng bộ `<meta name="theme-color">`.
- Token light (đã chỉnh để đạt WCAG AA ≥ 4.5:1 trên nền trắng):

| Token | Dark | Light |
|---|---|---|
| background | `#0a0a0a` | `#ffffff` |
| sidebar | `#171717` | `#fafafa` |
| panel | `#171717` | `#ffffff` |
| panel-2 | `#262626` | `#f5f5f5` |
| accent | `#262626` | `#f5f5f5` |
| foreground | `#fafafa` | `#0a0a0a` |
| muted-foreground | `#a1a1a1` | `#737373` |
| subtle | `#a1a1a1` | `#737373` |
| line | `#ffffff1a` | `#e5e5e5` |
| input | `#ffffff26` | `#e5e5e5` |
| lime (chữ/nét) | `#d4f45a` | `#447108` |
| lime fill (nền nút) | `#e5e5e5` | `#171717` |
| lime-soft | `#a9c454` | `#557318` |
| coral | `#ff7355` | `#c23d1d` |
| gold | `#f6c76d` | `#8f6200` |
| mint | `#8fe8bd` | `#0f7556` |
| sky | `#b9c9ff` | `#3b50bf` |

- Khi port: khai báo token bằng CSS variables trong `theme.css` dưới `[data-theme='light']`. Không hard-code hex trong component (prototype đang `Object.assign(T, …)` để vẽ chart; ở bản thật chart đọc `getComputedStyle`).

## 3. Ánh xạ component prototype → `apps/web/`

| Prototype | Đích trong `apps/web/src` | Ghi chú |
|---|---|---|
| `Panel`, `PageTitle`, `Field`, `Badge`/`Pill`, `StockLink` | `components/ui.tsx` (đã có) | Đồng bộ prop `glow`, `right`, `noPad` |
| `VerdictPill`, `PhasePill`, `StagePill`, `ScoreBar`, `HeatStrip` | `components/ui.tsx` | Đọc nhãn/màu từ `lib/domain.ts` (enum chung, xem `10-analytics-methodology.md` §1) |
| `Freshness`, `SessionState`, `Locked`, `Skeleton`, `EmptyState`, `ErrorState`, `Disclaimer` | `components/ui.tsx` | Mới (R5 trong `06-upgrade-plan.md`) |
| `Segmented`, `Tabs`, `Dialog`, `Flash`, `Pct`, `Spark` | `components/ui.tsx` | Mới. `Dialog` cần focus trap + Esc |
| `IndexChart`, `CandleChart`, `MultiLineChart` | `components/charts/` | SVG tự viết (không dùng `lightweight-charts`), giữ overlay vùng mua/SL/TP |
| `RRGChart`, `RadarScore`, `FlowBars` | `components/charts/` | SVG thuần, giữ animation đuôi |
| `StockTable`, `RadarScatter`, `PlanGrid`, `AnalystCard` | `features/analysis/`, `features/stocks/` | `StockTable` hỗ trợ `lockedRest` (hàng bị khóa cuối bảng) |
| `Sidebar`, `Topbar`, `CommandPalette`, `MobileTabBar`, `Drawer`, `Footer`, `ThemeToggle` | `components/AppShell.tsx` + `components/shell/*` (nav ở `shell/nav.ts`) | Nav theo §4 |
| `TierSwitch` | `components/dev/TierSwitch.tsx` | Chỉ dev/staging |
| `Hero`, `MethodStory`, `Manifesto`, `Features`, `Personas`, `Finale` | `features/landing/{hero,story,sections}/`, engine cuộn ở `features/landing/motion/`, CSS ở `styles/landing/` | Ghim chỉ khi ≥ 1024×620 và cho phép chuyển động; `prefers-reduced-motion` hiện khung đã hoàn tất. `film/`, `whiteboard/`, `desk3d/` còn trên đĩa nhưng không import |
| `AIChat`, `AIBlock`, `AgentsPage`, `ComparePage` | `features/ai/` | Engine kịch bản `engine.ts`, render khối ở `blocks.tsx` |
| `StrategyPage`, `MacroPage`, `RadarPage`, `ScreenerPage`, `BoardPage`, `PortfolioPage`, `JournalPage`, `AlertsPage`, `SettingsPage` | `features/{strategy,macro,analysis,screener,board,workspace,alerts}/` | Fixture đặt cạnh feature (`fixtures.ts`) cho phần chưa có trong `MarketSource` |
| Mock data (`STOCKS`, `SECTORS`, `REGIME`, `BREADTH`, `NEWS`…) | `snapshotSource` / fixture contracts | Không copy vào component; bổ sung field còn thiếu vào `src/data/*.json` |

## 4. Điều hướng và quy ước route

- Nhóm nav theo prototype, cộng mục Tin tức (D2): **THỊ TRƯỜNG** (Tổng quan, Chiến lược chỉ số, Sóng ngành, Vĩ mô, Tin tức) · **CƠ HỘI** (Bàn phân tích, Radar mua sớm, Bộ lọc, Bảng giá) · **TRỢ LÝ AI** (Hỏi AI, Agents, So sánh mã) · **CỦA BẠN** (Watchlist, Danh mục, Nhật ký luận điểm, Cảnh báo) · đáy: Cài đặt + thẻ gói hiện tại.
- **Giữ route đang có** trong `apps/web/`. Prototype ghi `/dashboard/chien-luoc-chi-so`, sản phẩm dùng `/dashboard/chien-luoc`.
- Tin tức: có mục riêng trong nhóm THỊ TRƯỜNG (icon `Newspaper`), route `/dashboard/tin-tuc`. Vẫn giữ lối vào từ Tổng quan, Chi tiết mã và command palette.
- Mobile (< 768px): tab bar 5 mục (Tổng quan, Sóng ngành, Radar, Watchlist, Thêm) + drawer.
- Phím tắt: `⌘K`/`Ctrl+K` và `/` mở command palette; `Esc` đóng dialog/palette.

## 5. Yêu cầu chất lượng khi port

- **Khả năng tiếp cận:** WCAG 2.1 AA cả hai theme; link "Bỏ qua tới nội dung"; `role="meter"` cho thanh tỷ trọng/điểm; mọi biểu đồ có bản tóm tắt dạng text (`aria-label` hoặc bảng ẩn); focus nhìn thấy được; không truyền nghĩa chỉ bằng màu (tăng/giảm có dấu `+`/`−`).
- **Chuyển động:** tắt animation khi `prefers-reduced-motion`. Flash giá chỉ khi giá thực sự đổi.
- **Số liệu:** `tabular-nums`, căn phải, dấu trừ là `−` (U+2212), định dạng số kiểu Việt Nam (`1.284,36`) theo hàm format trong `lib/market.ts`.
- **Bo góc = 0** ở mọi thành phần; không bóng đổ nặng, không emoji.
- **Disclaimer** "Không phải khuyến nghị đầu tư." ở footer mọi màn dashboard và cạnh mọi kế hoạch giao dịch. Câu chữ cuối cùng chờ luật sư duyệt (`01-product-spec.md` §8).
- **Kiểm thử:** mỗi màn port xong phải có Playwright cho: Free (khóa), Pro (mở), `down` (banner), khối lỗi (`ErrorState`), mobile 375px, light theme. Cập nhật `scripts/verify.mjs` khi thêm route.
- Hiệu năng: chart và scene 3D lazy-load; trang dashboard đạt LCP < 2,5s trên 4G giả lập.

## 6. Chênh lệch prototype ↔ spec (sửa khi port, theo spec)

> Các dòng dưới đã xử lý khi port, trừ dòng ghi "Chưa xử lý". Kế hoạch giao dịch và regime đã khớp `10` v0.2 trong snapshot.

| Mục | Prototype | Spec (`01` §4) | Xử lý |
|---|---|---|---|
| Kế hoạch giao dịch | Mọi mã đều có plan; % TP tính theo điểm giữa vùng mua | Plan chỉ có cho 4 stage, còn lại `plan: null`; mọi % tính theo giá tham chiếu E (`10` §9) | `PlanGrid`/`StockDetail` phải có trạng thái "Chưa có kế hoạch" |
| Regime | 80%, "ngưỡng cảnh báo 5" | Công thức cho 85%, ngưỡng 4 (`10` §8) | Lấy số từ `market_regime`, không ghi cứng |
| Đơn vị giá | USD: Pro $20 ($16/năm), Max $100 ($80/năm) | VND: Pro 249.000₫, Max 699.000₫, năm −20% | Theo spec; giá đọc từ `plans` ở server |
| Team | "Liên hệ" | từ 2.990.000₫ / 5 ghế | Theo spec |
| Free · Bàn phân tích | Chi tiết cho VN30 | VN30 + 5 mã/ngày ngoài VN30 | Theo spec, thêm bộ đếm "còn N lượt xem hôm nay" |
| Free · RRG | Không đuôi | Ngành cấp 1, không đuôi | Theo spec, thêm chọn cấp ICB |
| Intraday | Pro 5 phút, Max 1 phút | Chỉ Max (1 phút); Pro: 10 năm EOD | **Đã chốt theo spec (D1):** bỏ dòng "5 phút" của Pro ở pricing, bảng so sánh và `TIERS` |
| Backtest | Chỉ Max | Pro: thống kê có sẵn; Max: tự chạy theo tham số | Theo spec |
| Tùy chỉnh trọng số 6 nhà phân tích | Chỉ liệt kê ở Team | Pro 1 preset, Max 10, Team preset chung | Theo spec |
| Free · cảnh báo | 3, Email | 3, Email | Khớp |
| Trial | "Dùng thử Pro" | 7 ngày, không cần thẻ | Ghi rõ trên nút: "Dùng thử Pro 7 ngày" |
| FAQ "Dữ liệu lấy từ đâu" | "từ sàn HOSE, HNX, UPCOM" | Chưa có hợp đồng data vendor | Sửa câu chữ sau khi có kết quả xin phép DNSE/SSI (`05-roadmap.md` Phase 0) |
| Tên nhà phân tích | "Vĩ mô & Ngành" | "Vĩ mô/Ngành" | Dùng "Vĩ mô & Ngành" (theo prototype) |
| Bộ lọc đã lưu | 1 / 10 / 50 (đã port nguyên) | Free — · Pro 3 · Max 30 | **Chưa xử lý**, chờ chốt số (`01` §4.4, `12` Q9) |
| Hỏi AI, Agents | Free 10 câu/ngày; Agents 1/5/20 | Có từ `01` v0.2, theo số của UI | Đưa vào `entitlements.yaml` |

## 7. Quyết định UI đã chốt (07/11/2026)

| # | Câu hỏi | Quyết định | Ảnh hưởng |
|---|---|---|---|
| D1 | Pro có nến intraday 5 phút? | **Không.** Intraday chỉ cho Max (1 phút); Pro dùng EOD 10 năm | Giữ nguyên `01` §4.2. Không cần lưu nến 5 phút |
| D2 | Tin tức có mục riêng trong nav? | **Có**, trong nhóm THỊ TRƯỜNG, sau Vĩ mô | Sidebar, drawer mobile, command palette |
| D3 | Light theme phát hành khi nào? | **Khai báo token ở S1, ẩn nút chuyển** tới khi 6 màn chính port xong và có test cả hai theme. **07/11: đã bật mặc định** (có e2e cho theme sáng) | Cờ `HM_LIGHT_THEME` (mặc định bật, `0` để tắt); component bắt buộc dùng CSS variables |
| D4 | Landing hiện có xử lý thế nào? | **Thay toàn bộ bằng bản prototype** (motion film, persona, chain, pricing, FAQ) | Viết lại test landing (`benefit-scenes.spec.ts`, `market-scene.spec.ts`); bỏ các scene 3D cũ không dùng. Prompt D mục 1 (landing) bỏ qua, chỉ chạy mục 2–6 |
| D5 | Onboarding chọn ngành | Theo Prompt D mục 4: 3 bước (phong cách đầu tư → 3 ngành quan tâm → mã đầu tiên vào watchlist), route `/bat-dau` | Lưu vào workspace (`preferences.sectors`) |
| D6 | Lời chào khi chưa có tên | Dùng `display_name`; nếu trống thì "Chào bạn, bắt nhịp nhé." | Tổng quan |

## 8. Thứ tự port

| Sprint | Port | Trạng thái |
|---|---|---|
| S1 | Token dark + light vào CSS variables; primitives §3 vào `ui.tsx`; `lib/domain.ts` (enum) | ✅ |
| S2 | `AppShell` mới; Tổng quan; Chi tiết mã (`CandleChart`); Watchlist; `Locked`/`Freshness` nối `meta` từ `snapshotSource` | ✅ |
| S3 | Sóng ngành (`RRGChart`); Bàn phân tích; Radar | ✅ (UI; dữ liệu vẫn từ `snapshotSource`, chưa `gatewaySource`) |
| S4 | Chiến lược; Landing mới thay toàn bộ (D4) | ✅ |
| Thêm | Vĩ mô, Bộ lọc, Bảng giá, Danh mục, Nhật ký, Cảnh báo, Cài đặt (Prompt A–C); Hỏi AI, Agents, So sánh mã | ✅ |
| Phase 2–3 | Auth mới, onboarding, SEO pages, Thanh toán (Prompt D); Admin (Prompt E) | ⬜ Chưa có thiết kế |
