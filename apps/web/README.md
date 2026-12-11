# VietLens · Web (workspace package `@horsemoon/web`)

Ứng dụng web của VietLens: landing, xác thực và terminal phân tích `/dashboard`. **TanStack Start + React 19 + TypeScript + Tailwind v4, quản lý bằng pnpm.** Giao diện là component TSX; không dùng HTML template, `dangerouslySetInnerHTML` hay thao tác DOM để cập nhật dữ liệu.

> Tài liệu chi tiết về hiện trạng, các seam tích hợp và nợ kỹ thuật: [`docs/11-web-as-built.md`](../../docs/11-web-as-built.md). Kiến trúc đích: [`docs/02`](../../docs/02-architecture.md), [`docs/06`](../../docs/06-upgrade-plan.md). Câu hỏi kiến trúc còn mở: [`docs/12`](../../docs/12-architecture-exploration.md).

## Chạy dự án

Yêu cầu Node.js **22.13+** và pnpm **11.10+**. Tài khoản và workspace lưu ở Postgres (schema `app`), nên cần `infra/.env` (sao từ `infra/.env.example`) và `task infra:up db:migrate db:seed`. Cài từ gốc monorepo:

```sh
pnpm install --frozen-lockfile
pnpm dev            # http://localhost:3000, terminal demo ở /dashboard
```

```sh
pnpm build
pnpm start          # server.mjs (srvx)
```

| Biến                                       | Mặc định                | Tác dụng                                                                                       |
| ------------------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------- |
| `PORT`                                     | 3000                    | Cổng production server                                                                         |
| `WEB_DATABASE_URL`                         | —                       | Postgres cho web, role `hm_web` (schema `app`). Không dùng `DATABASE_URL` (superuser)          |
| `BETTER_AUTH_SECRET`                       | —                       | Secret của Better Auth, ≥ 32 ký tự (`openssl rand -hex 32`). Cũng mã hoá khoá JWKS             |
| `BETTER_AUTH_URL`                          | —                       | URL gốc của web (`http://localhost:3000`); là `iss` của token gửi Gateway                      |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | trống                   | Đủ cả hai thì bật đăng nhập Google. Redirect URI: `{BETTER_AUTH_URL}/api/auth/callback/google` |
| `SMTP_URL`, `MAIL_FROM`                    | `smtp://localhost:1025` | Gửi email xác minh và đặt lại mật khẩu. Dev: Mailpit, giao diện http://localhost:8025          |
| `HM_ADMIN_EMAILS`                          | trống                   | Danh sách email admin, phân tách bằng dấu phẩy (xem mục Quản trị)                              |
| `BETTER_AUTH_API_KEY`                      | trống                   | Tuỳ chọn: nối dashboard Better Auth (xem mục Better Auth dashboard). Không commit              |
| `NODE_ENV=production`                      | —                       | Cookie phiên có thuộc tính `Secure` (bắt buộc khi chạy HTTPS)                                  |
| `VITE_HM_DEMO_TIER_SWITCH`                 | bật ở dev               | Mở `/dashboard/design-system`                                                                  |
| `VITE_HM_LIGHT_THEME`                      | `1`                     | `0` ẩn nút đổi theme, cố định nền tối                                                          |
| `HM_MARKET_SOURCE`                         | `snapshot`              | `gateway`: trang cổ phiếu đọc nến và kế hoạch từ Gateway (đọc mỗi request)                     |
| `HM_GATEWAY_URL`                           | `http://localhost:8081` | Địa chỉ Gateway, chỉ dùng ở server                                                             |
| `HM_INTERNAL_SECRET`                       | —                       | Secret ký token nội bộ gửi Gateway (≥ 32 byte, cùng giá trị với Gateway)                       |
| `HM_WS_SECRET`                             | —                       | Secret riêng cho token WebSocket (≥ 32 byte, cùng giá trị với Gateway)                         |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`   | —                       | Cặp khóa Web Push (`npx web-push generate-vapid-keys`); worker dùng cả hai, web chỉ cần public |
| `VAPID_SUBJECT`                            | `mailto:…`              | Liên hệ gửi trong VAPID                                                                        |

Gateway cần thêm `HM_AUTH_JWKS_URL` (`{BETTER_AUTH_URL}/api/auth/jwks`) và `HM_AUTH_ISSUER` (đúng bằng `BETTER_AUTH_URL`) để xác minh token người dùng Ed25519 mà web gửi trong `X-HM-User-Token`. Mẫu ở `infra/.env.example`.

## Cấu trúc

| Thư mục                                                              | Trách nhiệm                                                                                                            |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/routes/`                                                        | File routes TanStack (mỏng: loader → component); route động cho cổ phiếu/bài tin, 404 đúng HTTP status                 |
| `src/components/`                                                    | `ui.tsx` (primitives của design system), `charts/` (biểu đồ SVG tự viết), `shell/` (sidebar, top bar, palette, mobile) |
| `src/features/landing/`                                              | Landing: `motion/` (engine cuộn), `hero/` (bầu trời canvas), `story/` (chuyện phương pháp), `sections/`, FAQ, liên hệ  |
| `src/features/overview/`, `strategy/`, `sectors/`, `macro/`, `news/` | Nhóm THỊ TRƯỜNG                                                                                                        |
| `src/features/analysis/`, `screener/`, `board/`, `stocks/`           | Nhóm CƠ HỘI và chi tiết mã                                                                                             |
| `src/features/ai/`                                                   | Nhóm TRỢ LÝ AI: Hỏi AI (`engine.ts` kịch bản), Agents, So sánh mã                                                      |
| `src/features/workspace/`, `alerts/`, `portfolio/`, `journal/`       | Nhóm CỦA BẠN và Cài đặt                                                                                                |
| `src/features/design-system/`                                        | Trang Design System nội bộ (chỉ dev/staging)                                                                           |
| `src/lib/market/`                                                    | **Seam dữ liệu thị trường**: `MarketSource`, `snapshotSource`, dữ liệu sinh tất định, `MarketContext`                  |
| `src/lib/`                                                           | `domain.ts` (nhãn, gói, độ tươi, phiên), `workspace.ts` (Zod schema), `AppProvider.tsx`, `hm-state.tsx`, format        |
| `src/server/`, `src/lib/auth-client.ts`                              | Postgres (pg), Better Auth, phiên, workspace có revision                                                               |
| `src/data/`                                                          | Snapshot 05/11/2026: 39 mã, 10 ngành, 16 tin, thị trường, BCTC một số mã, workspace demo                               |
| `src/theme.css`, `src/styles/hm.css`, `public/assets/`               | Token màu dark/light, typography, font local                                                                           |

## Dữ liệu và hành vi

- **Dữ liệu thị trường** là snapshot mô phỏng ngày 05/11/2026, đọc qua `MarketSource` (`lib/market/source.ts`). Nến, chuỗi chỉ số, đuôi RRG, khối ngoại và BCTC 8 quý được sinh tất định theo mã. Vĩ mô, sổ lệnh bảng giá, lịch sử gửi cảnh báo và kết quả agent là dữ liệu mẫu đặt cạnh từng feature. Không có dữ liệu realtime, không gửi lệnh thật.
- **Demo (chưa đăng nhập):** workspace riêng mỗi trình duyệt tại `localStorage['horsemoon:workspace:v2']`, bắt đầu với dữ liệu minh họa, đồng bộ giữa các tab bằng `storage` event.
- **Tài khoản (Better Auth, Postgres schema `app`):** đăng ký, đăng nhập, đăng xuất, hồ sơ, đổi mật khẩu (thu hồi phiên khác), đăng xuất thiết bị khác, xuất dữ liệu JSON, xoá tài khoản (nhập lại mật khẩu). Mật khẩu băm bằng scrypt (mặc định của Better Auth), 8-72 ký tự. Bắt buộc xác minh email trước khi đăng nhập; đăng ký trùng email vẫn trả 200 chung chung để không lộ email đã tồn tại. Có đăng nhập Google (khi đặt `GOOGLE_*`), quên mật khẩu qua email (`/forgot-password` → `/reset-password`, đặt lại thì thu hồi mọi phiên). Giới hạn 100 request / 10 giây mỗi IP cộng luật chặt hơn của Better Auth cho đăng nhập. Tài khoản mới có workspace rỗng.
- **Sau reverse proxy:** IP lấy từ `X-Forwarded-For`, nên proxy phải ghi đè header này bằng đúng một IP client (hoặc cấu hình `trustedProxies`). Bộ đếm giới hạn nằm trong bộ nhớ của từng tiến trình, nên chỉ đúng khi chạy một instance.
- **Workspace** (watchlist, giao dịch, nhật ký luận điểm, cài đặt, bộ lọc đã lưu, cảnh báo, kênh thông báo, agents + nhật ký chạy, bộ so sánh) là một document Zod. Server kiểm schema và toàn bộ lịch sử giao dịch, ghi trong transaction có `revision` để từ chối ghi đè dữ liệu đã đổi ở tab khác. Workspace cũ thiếu các mục mới vẫn đọc được.
- **Danh mục:** giá vốn bình quân có phí mua; bán một phần ghi nhận lãi/lỗ đã chốt sau phí bán. Không cho bán trước khi sở hữu hoặc bán vượt khối lượng. Giá nhập đơn vị nghìn đồng, tiền hiển thị VND. Đường hiệu suất so với VNINDEX là **mô phỏng** từ vị thế hiện tại.
- Gói: mọi phiên là Max (dự án mã nguồn mở, miễn phí); tier vẫn được ký vào token Gateway.
- **Hỏi AI / Agents / So sánh mã** không gọi mô hình ngôn ngữ. `features/ai/engine.ts` nhận diện mã và ý định rồi dựng câu trả lời `{steps, parts, sources}` từ dữ liệu đã tính. Khi có backend, thay engine bằng endpoint trả cùng cấu trúc. Lịch sử hội thoại chỉ giữ trong phiên.
- **Chưa kết nối:** email tư vấn, 2FA, gửi thật qua Telegram/Zalo/Webhook (kết nối kênh chỉ được ghi nhận). Form liên hệ lưu bản nháp và báo rõ chưa gửi.

## Workspace, cảnh báo, AI (workstream F)

- Dữ liệu thị trường của Watchlist, Danh mục, Nhật ký, Cảnh báo, Hỏi AI, Agents đi qua `src/server/market-reader.server.ts`: mặc định đọc `mkt.*` bằng role `hm_web`; `HM_MARKET_SOURCE=gateway` đọc `quotes`/`search` từ Gateway. Không có dữ liệu thì trang hiện EmptyState, không bịa số.
- Cảnh báo, kênh thông báo, agents nằm ở bảng `app.*` (`0004`); blob workspace cũ được chuyển sang một lần khi đọc. Gửi cảnh báo: chạy `task dev:alerter` (Mailpit: http://localhost:8025).
- Hỏi AI chạy engine quy tắc ở server (`askAi`), đếm lượt ở `app.usage_counters`. Worker agents chạy trong tiến trình web (mỗi 60 s); tắt bằng `HM_AGENTS_WORKER=off`.
- Hạn mức theo gói: `src/server/limits.server.ts` (khớp `packages/contracts/entitlements.yaml`, có test).

## Gateway (lát cắt đầu tiên)

- `HM_MARKET_SOURCE=gateway` chỉ ảnh hưởng trang `/dashboard/stocks/:mã`. Gateway lỗi thì trang vẫn dựng từ snapshot, khối nến và kế hoạch báo thiếu. Mã chưa nạp trả 404. Các trang khác vẫn đọc snapshot.
- Bộ lọc `/dashboard/screener/performance`, `tich-luy`, `hoi-dieu-chinh` chỉ đọc Gateway (`/internal/v1/screeners/*`, không có đường snapshot; Gateway lỗi thì hiện trạng thái lỗi). `/dashboard/screener` chuyển tới Hiệu suất; bộ lọc tự tạo ở `/dashboard/screener/custom`.
- Factor Lab `/dashboard/factor-lab` (có backtest tùy chỉnh) và `/dashboard/hieu-suat-tin-hieu` (công khai) đọc kết quả nhân tố từ Gateway; loader ở `src/lib/market/factors.server.ts`, giao diện ở `src/features/factors/`.
- Biểu đồ `/dashboard/chart?symbol=HPG&tf=1D` dùng TradingView Lightweight Charts (Apache 2.0, giữ logo TradingView). Có SMA20/50, BB(20,2), SAR, RSI(14) và MCDX; chỉ báo mở cho mọi gói. Công thức chỉ báo nằm ở `src/lib/market/indicators.ts`.
  - Khung `tf`: 1H, 4H, 1D, 1W, 1M cho mọi gói. 1H đọc `getBars({tf:'1H'})` (bảng `mkt.ohlcv_1h`, job `intraday_bars_1h`), 4H ghép từ 1H theo khối 4 giờ giờ VN; 1W/1M ghép từ nến ngày. Logic ở `src/features/chart/timeframes.ts`.
  - Nút "Màu": 4 bộ màu sẵn và chỉnh từng màu, lưu trong localStorage `hm-chart-colors` (`src/features/chart/chart-theme.ts`).
- Số kế hoạch nằm ở `src/data/stock-plans.json`, chỉ import từ `plans.server.ts`. `pnpm build` chạy `pnpm check:bundle` và thất bại nếu `dist/client` chứa các số đó.
- `pnpm verify` và Playwright ghim `HM_MARKET_SOURCE=snapshot`. Chế độ gateway kiểm bằng `task smoke:gateway` (cần Postgres, Gateway và web đang chạy).

## Quản trị / Admin

- `HM_ADMIN_EMAILS` là danh sách email phân tách bằng dấu phẩy, không phân biệt hoa thường, chỉ đặt trong `infra/.env` (git-ignored). Không commit địa chỉ thật; mẫu dùng `admin@example.com`.
- Admin cần email đã xác minh. Vai trò được đồng bộ mỗi lần đăng nhập, nên địa chỉ mới thêm vào danh sách phải đăng xuất rồi đăng nhập lại mới có quyền. Gỡ địa chỉ khỏi danh sách thì mất quyền ngay (kiểm tra theo danh sách ở mỗi request). Admin có gói Max.
- Trang `/dashboard/admin` (link trong menu tài khoản, chỉ admin thấy; người khác bị chuyển về `/dashboard`): tìm người dùng theo email, 20 mỗi trang, xem phiên, khoá (ban), mở khoá, xoá người dùng. Admin trong danh sách không bị khoá hay xoá được.
- Vai trò không sửa được trên UI hay API: server chỉ cho 5 endpoint `/admin/*` (list-users, list-user-sessions, ban-user, unban-user, remove-user); mọi đường dẫn khác trả 403.
- Không bật `session.cookieCache` của Better Auth nếu chưa kiểm lại độ trễ của ban và vai trò: hiện mọi request đọc phiên từ DB nên khoá và gỡ quyền có hiệu lực ngay.

## Better Auth dashboard

Tuỳ chọn. Đặt `BETTER_AUTH_API_KEY` (lấy từ dashboard Better Auth, chỉ để trong `infra/.env`, không bao giờ commit) thì server đăng ký plugin `dash()` của `@better-auth/infra`. Không có key thì plugin không được nạp và không có gì gửi đi. Test và e2e luôn ép key rỗng.

- **Cách nối:** Base URL `http://localhost:3000`, base path `/api/auth`. Dashboard trên cloud có gọi được `localhost` hay không (CORS, tunnel) chưa được kiểm chứng.
- **Quyền riêng tư:** khi có key, server gửi nền tới `dash.better-auth.com` các sự kiện: đăng ký, đăng nhập, đăng nhập thất bại, đăng xuất, tạo/thu hồi phiên, gửi và xác minh email, yêu cầu và hoàn tất đặt lại mật khẩu, liên kết tài khoản, đổi mật khẩu, cập nhật hồ sơ, ban/unban, đổi vai trò, xoá người dùng. Mỗi sự kiện mang **id, email và tên người dùng**; đăng nhập thất bại mang **email đã gõ**, kể cả tài khoản không tồn tại; kèm **IP client** (từ `X-Forwarded-For`), mã quốc gia nếu proxy có đặt và phương thức đăng nhập. Tắt gửi IP (`disableIpTracking`) sẽ tắt luôn giới hạn theo IP của Better Auth nên không đặt.
- **English:** with the key set, the server sends background events (sign-up, sign-in, failed sign-in, sign-out, sessions, email verification, password reset, account link, password and profile changes, ban/unban, role changes, user deletion) to `dash.better-auth.com`. Each carries the user's id, email and name; a failed sign-in carries the email that was typed, even for unknown accounts; all carry the client IP and sign-in method.
- **Bảo mật:** người giữ tài khoản Better Auth cloud cùng API key có thể dùng mọi endpoint `/dash/*` (liệt kê, xuất, xoá người dùng, đặt mật khẩu...), vượt qua `HM_ADMIN_EMAILS`. Server chặn (403 `DISABLED`) hai endpoint nguy hiểm nhất: `/dash/execute-adapter` (đọc/ghi bất kỳ bảng nào, gồm hash mật khẩu và khoá JWKS) và `/dash/impersonate-user` (GET, tạo phiên của người khác, kể cả admin). Phần còn lại của dashboard vẫn mở; coi API key như secret.

## Giao diện sáng / tối

Mặc định nền tối; nút ☀/☾ trên top bar, menu tài khoản và trang Cài đặt chuyển sang nền sáng. Lựa chọn lưu ở `localStorage['hm-theme']`, áp lên `<html data-theme>` bằng script nhỏ trong `<head>` trước khi trang hiển thị (không nháy). Token sáng nằm trong `src/styles/hm.css` (`[data-theme='light']`); component chỉ dùng CSS variables.

## Landing

- **Hero** (`hero/`): bầu trời vẽ bằng canvas, mỗi ngành một đường thuỷ triều. Mặt trăng là một quả cầu kính (`OrbCanvas.tsx`, mô hình thuần trong `orb.ts`): bên trong là các đồng coin quay theo quỹ đạo 3D, xoay nhẹ theo con trỏ. Mã chứng khoán trong cầu là mã thật của phiên, viền theo dấu thay đổi trong ngày; BTC, ETH, SOL và vàng chỉ là hình trang trí, không kèm giá vì sản phẩm không có dữ liệu của chúng. Từ 640px, thỉnh thoảng một đường sóng nổi lên một thẻ số liệu của ngành đó: tên, % thay đổi chỉ số ngành trong ngày và đường 13 tuần (`skyBlips` trong `sky.ts`). Dưới hero là dải giá chạy (`MarketTape.tsx`) có nút tạm dừng.
- **Manifesto** sáng dần theo cuộn, kèm số đếm lên (`sections/Manifesto.tsx`). Ngay dưới là bức tường số liệu (`sections/StatArc.tsx`): mỗi con số của câu có một thẻ kèm hình vẽ từ dữ liệu phiên (mỗi chấm một mã, mỗi đường một ngành, sáu điểm của mã minh hoạ, đường số 0). Từ 1024px các thẻ đứng trên một cung lõm 3D, mở dần khi cuộn; nhỏ hơn thì là lưới phẳng 2×2.
- **Chuyện phương pháp** (`#method`, `story/`): bốn chương ghim màn hình khi cuộn. Chỉ ghim khi màn hình rộng ≥ 1024px, cao ≥ 620px, cho phép chuyển động và bật script; ngược lại (màn nhỏ/thấp, `prefers-reduced-motion`) các chương xếp dọc, mỗi cảnh hiện khung đã hoàn tất. Trang chỉ nói "chưa có kế hoạch" khi giai đoạn giá của mã minh hoạ không mang kế hoạch (`planState` trong `story/model.ts`); điểm analyst thiếu hiện "—".
- Ba ô tính năng (`#features`) nghiêng theo con trỏ; ô chế độ thị trường có đồng hồ bốn vùng (`sections/RegimeDial.tsx`) với kim chỉ đúng chế độ hiện tại và số VNINDEX của phiên. Persona là coverflow 3D ba thẻ từ 1024px (vẫn là tablist; thẻ bên cạnh bấm được bằng chuột, bàn phím dùng tab). Tiếp theo là FAQ, màn kết (`#contact`) với CTA tới `/sign-up` hoặc `/dashboard`. Đây là minh họa phương pháp, không phải dữ liệu giao dịch trực tiếp. Gateway sập → `LandingStatic` (hero, FAQ, màn kết; không số liệu).
- **Engine chuyển động** `features/landing/motion` không dùng thư viện animation: `useScrub` đo trong rAF và ghi `--p` (0…1) lên phần tử, CSS đọc biến đó để vẽ; `useTilt` ghi `--tx`/`--ty` (−1…1) theo con trỏ. Phần 3D dùng CSS transform và canvas 2D tự chiếu phối cảnh (`motion/space.ts`), đường cong SVG ở `motion/curve.ts`; không dùng WebGL. Style ở `src/styles/landing/*.css`. `prefers-reduced-motion`: mọi thứ hiện khung đã hoàn tất.
- **Còn trên đĩa, không được import, chờ xoá:** `film/`, `whiteboard/`, `HeroBackdrop.tsx`, `HeroCard.tsx`, `HeroDesk.tsx`, `desk3d/`. Vì vậy landing không còn dùng `three` (dependency vẫn còn trong `package.json`).
- Test: `content.test.ts` (Vitest) fail khi một chuỗi tiếng Việt truyền vào `t()` thiếu bản tiếng Anh; e2e landing: `pnpm build && pnpm exec playwright test tests/landing.spec.ts` (23 test).

## Kiểm tra

```sh
pnpm typecheck
pnpm test          # Vitest (cần Postgres): lọc snapshot, schema workspace, giá vốn/phí/lãi lỗ, Better Auth, quản trị, revision, BCTC, luận điểm, phân bổ
pnpm build
pnpm test:e2e      # Playwright (cần Postgres và Mailpit)
pnpm verify        # smoke toàn bộ URL + 404, cần server :3000 (đổi bằng BASE_URL)
pnpm format:check
```

- **Điều kiện chạy test:** Postgres đã migrate (role `hm_web` có trong `0002_app_auth.sql`) và, cho e2e, Mailpit (SMTP 1025, UI 8025) để lấy link xác minh email. Bật bằng `task infra:up`. Mỗi lần chạy Vitest và Playwright tạo một database tạm (`hm_vitest_*`, `hm_e2e_*`) rồi xoá, nên không đụng dữ liệu thật.
- **Sự cố đã biết:** `task infra:up` hiện lỗi khi kéo image `minio/minio` (không còn trên Docker Hub). Chỉ cần Postgres và Mailpit thì chạy: `docker compose -f infra/docker-compose.yml up -d --wait postgres mailpit`.
- Playwright chạy trên production build, cổng 4317; không tạo tài khoản test trong database thật. Chưa có Chromium: `pnpm exec playwright install chromium`.
