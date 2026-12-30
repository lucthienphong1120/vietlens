# 05 · Roadmap & Planning

> Giả định: 1–2 dev full-stack (bạn + 1 người), làm việc theo sprint 2 tuần. Có thể co giãn theo nguồn lực.

> **Phase 0–1 được thay bằng lộ trình S1–S4 trong [06-upgrade-plan.md](06-upgrade-plan.md) §5**: nâng cấp dần trên UI `apps/web/` có sẵn, không dựng lại frontend. Phase 2–5 giữ nguyên.
>
> **Trạng thái 11/12/2026:** web đọc dữ liệu thật qua Go Gateway theo mặc định (`HM_MARKET_SOURCE=snapshot` chỉ còn cho test/offline). Pipeline EOD (VCI → Postgres → analytics) và alerter email đã có, kèm hướng dẫn cài lên VPS Linux (`18-vps-linux-setup.md`, `infra/vps/`). Phần còn chặn: nguồn dữ liệu thứ hai, quyền dữ liệu/pháp lý, thanh toán. Các checkbox dưới đây đo **phần backend/dữ liệu thật**, không phải UI. Rà soát nguồn API cập nhật ở `08-api-providers.md` và `16-provider-selection.md`. Việc kiến trúc kế tiếp: `12-architecture-exploration.md`.

## Phase 0 · Foundation (Tuần 1–3)

**Mục tiêu:** monorepo chạy được end-to-end với dữ liệu thật của 1 mã.
- [x] Tạo monorepo: `apps/web` (move frontend hiện có), `services/gateway`, `services/py`, `packages/contracts`, `infra/docker-compose.yml`
- [x] `Taskfile.yml`: `task infra:up` (postgres+timescale, redis, nats, minio, mailpit), `task dev` (web + gateway), `task test`, `task lint`. Chưa chạy thử `infra:up` trên máy dev
- [ ] Contracts + codegen (Go/Py/TS) cho `Symbol, Bar, Quote`: schema xong (12 schema + OpenAPI + `entitlements.yaml`, có `contracts:check`). **Codegen TS xong** (`openapi-typescript` → `gen/ts/gateway.ts`, web import `@horsemoon/contracts/gateway`, ADR 0003). Go/Pydantic vẫn viết tay
- [x] Migrations: `symbols, ohlcv_daily, trading_calendar, users, sessions`: bảng thị trường ở `0001_init.sql`, bảng người dùng/phiên ở `0002_app_auth.sql` (ADR 0002). Hiện có 22 file migration, mới nhất `0024_push_subscriptions.sql`
- [x] Rà soát tài liệu API và tình trạng adapter (DNSE, SSI, TCBS, FHSC, Vnstock/VCI/KBS, FiinGroup). Kết quả ở `08-api-providers.md` và `16-provider-selection.md`
- [ ] **Spike kiểm thử thực tế** với key thật, theo checklist ở `08-api-providers.md` §5. Ưu tiên quyền/quota, DNSE negotiated streams, SSI rate-limit/adjusted price, TCBS token/key lifecycle, FHSC fundamentals/flows và VCI quality. Cập nhật `04-data-sources.md`
- ~~**Gửi văn bản hỏi DNSE, SSI, TCBS và FHSC** về quyền hiển thị dữ liệu cho người dùng cuối: phí, điều kiện, dữ liệu đã xử lý và phạm vi key. Song song, xin báo giá datafeed (FiinGroup / nhà cung cấp khác)~~ **Bỏ, không cần (chủ dự án chốt 2026-12-11).**
- ~~**Gặp luật sư** về tư vấn đầu tư, bản quyền dữ liệu, market data license của HOSE/HNX/VNX và ToS của Vietcap/KBS (chạy song song, không chặn dev nội bộ, nhưng **chặn việc public**)~~ **Bỏ, không cần (chủ dự án chốt 2026-12-11).**
- [x] CI: lint + test 3 ngôn ngữ, kiểm tra codegen (`.github/workflows/ci.yml`: Go `vet`/`test -race`, Python `ruff`/`pytest`, web contracts check/codegen/typecheck/format/test/build)
- [x] Chốt ADR cho `12` Q1, Q2, Q10 (`docs/adr/0001`–`0003`) và làm lát cắt dọc đầu tiên (`12` §4)

**Done khi:** `/dashboard/co-phieu/HPG` hiển thị nến ngày thật từ Postgres qua Go BFF. *Đã đạt về code* (`GET /internal/v1/stock/{symbol}/bars`); còn các việc pháp lý/quyền dữ liệu.

## Phase 1 · Data Platform MVP (Tuần 4–8)

- [ ] Python ingest: chọn nguồn sau spike và xác nhận quyền. **Đã có** job VCI cho symbols, EOD (sáng + 16:40), nến 1H, corporate actions, financials, flows, company/cổ đông; lịch giao dịch từ DNSE (vẫn chạy khi thiếu DNSE, `e842d06`); tin RSS; vĩ mô. Tất cả chạy theo lịch trong `schedule.py`. Chưa có SSI/KBS/TCBS/FHSC adapter. Còn Đối soát EOD, corporate actions/adjusted price, financials, ratios và flows trước khi coi coverage/history là đạt
- [ ] Raw zone (MinIO) + replay
- [ ] Gateway: Adapter #1 + ACL + validator + tiered cache + singleflight + breaker + fallback DB. **Đã có:** gateway đọc Postgres, cache TTL + singleflight (`internal/cache`), circuit breaker (`internal/resilience`). **Còn:** adapter trong gateway (`provider/vci|ssi|kbs|dnse`) vẫn là khung trả `ErrNotImplemented`; dữ liệu đi qua ingest Python
- [x] Analytics: indicators, RRG ngành (ICB L2), 6 điểm chuyên viên v1 (rule-based), Early Score, trade plan, market regime (`services/py/analytics`, có test). Thêm: breadth, market brief, screener tích lũy/hồi/hiệu suất, factor lab
- [x] BFF: `overview`, `sectors/waves`, `desk`, `radar`, `stock/{symbol}` (+ bars, company, financials, flows, news, peers, quotes, search, macro, compare, screeners, backtests)
- [x] Frontend: server fn (`lib/market/api.ts`) + loader trong `market.server.ts` đọc Gateway mặc định; `HM_MARKET_SOURCE=snapshot` giữ fixture cho test/offline (`12` Q1, ADR 0001). Có `meta` thật cho badge `Freshness`
- [x] Admin tối thiểu: trang ingestion runs + provider health (`/dashboard/admin`, `/dashboard/admin/infra`, `GET /internal/v1/admin/infra`)

**Done khi:** toàn bộ dashboard hiện có chạy bằng dữ liệu thật EOD, ETL đêm tự chạy và xong trước 06:00. *Gần đạt:* lịch ETL và SLA 06:00 đã cấu hình, có service systemd; còn raw zone/replay và đo SLA thực tế trên VPS.

## Phase 2 · Realtime + Alerts (Tuần 9–13)

- [ ] Kiểm chứng `ingest-rt` DNSE WebSocket. Realtime giờ là tùy chọn, bản cài chỉ EOD vẫn chạy (`6858f55`); giới hạn stream đã thương lượng được áp dụng (`753f6f2`). Pool hiện giảm capacity theo `subscriptions_max` từ auth hoặc lỗi vượt cap; kiểm thử live 100/200, phân bố channel×symbol, dữ liệu thiếu khi đổi plan và fallback REST. Reconnect sau server close đã có backoff (`connLoop`, `DefaultBackoff`); còn proactive make-before-break rotation. Sau đó kiểm tra luồng DNSE → Redis → hub + nến 1m (`mkt.ohlcv_1m`)
- [x] WS hub + bảng giá realtime (F-52), Tổng quan realtime (`internal/realtime/hub.go`, `GET /ws`, `/dashboard/price-board`). Chưa kiểm thử tải
- [ ] Adapter thứ hai chỉ sau khi chọn provider và xác nhận quyền; SSI V3 / FHSC / TCBS / KBS là các ứng viên chưa tích hợp. Sau đó xây fallback chain, reconcile và kiểm tra chất lượng
- [x] Alerter: rule engine (giá trên/dưới, vol, điểm, đổi pha, tin), dedupe, nhật ký `alert_deliveries`, hạn mức cảnh báo theo gói (`cmd/alerter`)
- [x] Notify: email + Telegram bot + Web Push. **Email + in-app xong** (SMTP STARTTLS, giờ yên lặng, `4230c95`); **Telegram xong** (bot long-poll trong `cmd/alerter`, liên kết bằng mã một lần ở Cài đặt → Thông báo, migration `0020`); **Web Push xong**: `app.push_subscriptions` (`0024`), service worker + Cài đặt → Thông báo, worker `apps/web/scripts/push-worker.mjs`
- [ ] Radar intraday
- [x] Tin tức: crawler RSS (3 phút/lần) + gắn mã + sentiment v1 theo luật (`news_rules.py`, chưa dùng LLM)
- [x] Tách `alerts`/`notify` khỏi workspace blob thành bảng để alerter đọc được (`12` Q3): `app.alert_rules`, `alert_deliveries`, `notify_channels`, `notify_prefs` (`0004_app_mvp.sql`). Watchlist/trades/journal/settings/screens/comparisons đã sang `app.workspace_*` (`0022_workspace_tables.sql`)

**Done khi:** chaos test trong staging: tắt DNSE thì giá vẫn cập nhật qua REST fallback < 10s, UI hiện "trễ".

## Phase 3 · Monetization (Tuần 14–17)

- [ ] Entitlements (`entitlements.yaml`) + shaping ở BFF + gating trên UI. **Đã có:** UI khóa + CTA, shaping ở gateway (`internal/entitlement`), bộ đếm lượt phía server (`app.usage_counters`, `usage.server.ts`; hạn mức ở `limits.server.ts`). **Còn:** tier lấy từ subscription đã thanh toán, hạn mức một nguồn (`12` Q9)
- [ ] Thanh toán PayOS/SePay (VietQR) + VNPay. Webhook idempotent, gia hạn, hóa đơn điện tử
- [ ] Trial 7 ngày Pro, mã giảm giá, referral
- [ ] Trang `/ma/{SYMBOL}` + `/nganh/{slug}` SEO (SSR + CDN cache) + sitemap
- [ ] Market Brief email hằng ngày. Nội dung brief đã tạo hằng ngày (`brief.py` → `mkt.market_brief`); chưa gửi email
- [ ] Disclaimer và câu chữ (tự soạn, không qua luật sư: bỏ bước duyệt pháp lý theo chủ dự án 2026-12-11)
- [x] Giá gói đề xuất bằng VND trong `01-product-spec.md` §4.1. Landing hiện không có khối bảng giá, nên không còn chỗ nào hiển thị giá; màn mua gói thuộc Phase 3

**Done khi:** user có thể tự thanh toán, nâng gói và nhận đúng quyền trong < 1 phút, không cần thao tác tay.

## Phase 4 · Pro/Max depth (Tuần 18–24)

- [ ] Screener builder (F-41), preset trọng số (F-31). Đã có `/dashboard/screener/custom` và factor lab; chưa đối chiếu với spec F-41/F-31
- [x] Backtest tín hiệu (F-43) + trang công khai "Hiệu suất tín hiệu" (`/dashboard/hieu-suat-tin-hieu`, `GET /internal/v1/performance/public`, job backtest qua hàng đợi `app.jobs`)
- [ ] Paper trading (F-73), báo cáo hiệu suất (F-74). Đã có paper book cho danh mục factor (`paper.py`, `GET /internal/v1/paper/book`); paper trading cho từng user chưa có
- [x] Vĩ mô (F-61), so sánh mã (F-51), intraday chart cho Max (nến 1H từ `mkt.ohlcv_1h`; nến 1m cần realtime)
- [ ] Zalo OA, webhook alerts
- [ ] Trợ lý AI thật: engine Hỏi AI phía server (`server/ai.server.ts`, `features/ai/engine.ts`) và Agents có scheduler + worker (`agents.server.ts`, `agents-worker.server.ts`) đã nối web ở `/dashboard/ask-ai` và `/dashboard/agents`. Lớp LLM trong analytics (miner/screener/trader, nhật ký `mkt.llm_calls`, công tắc tắt) vẫn tách khỏi Hỏi AI; còn nối LLM thật vào hai màn này

## Phase 5 · Team & Scale (sau tuần 24)

- [ ] Workspace nhóm, phân quyền, xuất PDF/Excel, Public API + API key
- [ ] Ký hợp đồng data vendor trả phí, đưa vendor lên làm primary
- [ ] Mobile app (React Native/Expo) dùng lại BFF + WS
- [ ] Mô hình điểm số v2 (học máy, có kiểm định out-of-sample)

## Bảo mật · review mã nguồn 11/12/2026

Review **chỉ đọc source** @ `d11072b` theo `cloudflare/security-audit-skill`, 4 lane (auth/entitlement, gateway Go, Python/DB, web). Báo cáo ở Home Repo `reports/security-review-2026-12.md`, chi tiết `research_notes/security-review-2026-12/vl-*.md`. "Confirmed" = lần trọn đường đi trong mã, chưa tái hiện động. Bối cảnh: `apps/web/src/server/tier.server.ts:57-58` cho mọi session (kể cả khách) tier `max`, nên khách ẩn danh gây được các lỗi dưới đây và lấy được token WS. Phát hiện bề mặt public (CSP `unsafe-eval`, F-04) ghi ở `reports/pentest-bao-mat-2026-12-11.md`.

- [x] **VL-SECREV1211-FIX** (11/12, Claude Code): đã sửa GW-01/GW-02/W1/W2, D1/D2 một phần và phần lớn hardening. Kiểm tra: `go test ./internal/{auth,bff,cache,analysis,realtime,alerter}`, `GOOS=linux go build ./cmd/{api,ingest-rt,alerter}`, `pnpm typecheck`, `pnpm build`, 55 unit test web. Còn GW-03 (token one-time/re-auth) và các mục hardening ghi ở dưới.
- [x] **GW-01 symbol giả chiếm suất realtime** (Medium, confirmed): khách mở WS và đăng ký symbol giả khớp regex để chiếm chỗ trong nhu cầu stream (`hub.go`, `realtime/broker.go`, `cmd/ingest-rt/main.go`). Đã chặn symbol chưa có trong danh sách mã niêm yết ngay tại `sub`, giới hạn 200 symbol mỗi kết nối và 5000 kết nối tổng. Kiểm thử mới xác nhận từ chối cả khi danh sách chưa tải; bộ lọc ingest vẫn giữ làm lớp phòng thủ bổ sung.
- [x] **GW-02 cache screener/backtest không trần** (Medium, confirmed): mỗi tiêu chí lọc mới tạo entry `BacktestResult`, có thể làm heap gateway tăng (`bff/routes_analysis.go`, `cache/cache.go`). Đã thêm LRU, mặc định tối đa 1024 entry mỗi cache (backtest cấu hình tối đa 2048), dọn entry hết TTL khi cần chỗ và regression test. Không cần lượng tử hoá để bảo đảm giới hạn bộ nhớ của cache.
- [x] **W1 CSRF cho server function**: trước đây không có CSRF middleware (thiếu `src/start.ts`), handler nhận POST `content-type: text/plain;application/json` không preflight ⇒ JS trên origin cùng site (subdomain bị XSS/chiếm) gọi được `saveWorkspace`, `createAlert`, `saveNotifySettings`, `unlinkTelegram`, `createAgentFn`, `submitBacktest` bằng cookie Lax của nạn nhân. Đã sửa: `apps/web/src/start.ts` bật `createCsrfMiddleware` cho mọi request thay đổi trạng thái, trừ `/api/auth/*` (Better Auth tự kiểm Origin).
- [x] **W2 / AUTH-01 rate limit Better Auth dồn một bucket** (needs_validation, 2 lane độc lập cùng thấy): `infra/vps/nginx-site.conf` từng dùng `$proxy_add_x_forwarded_for` (nối thêm), Better Auth chỉ tin XFF một giá trị và không đặt `trustedProxies` ⇒ sau edge Node 1 mọi người dùng chung bucket 3 lần/10 s, spam là khoá đăng nhập/đăng ký/quên mật khẩu cả site. Đã sửa trong repo: `infra/vps/nginx-site.conf:28` đặt `X-Forwarded-For $remote_addr` và `apps/web/src/server/auth.server.ts:120-124` khai `trustedProxies` từ `TRUSTED_PROXIES`. Còn deploy nginx Node 1.
- [x] **D1 Mailpit + Postgres lộ nếu prod chạy `infra/prod`** (needs_validation): Mailpit SMTP bind `0.0.0.0:1025`, Postgres `listen_addresses=*`, đều host network (`infra/prod/docker-compose.yml`); nếu tường lửa host không chặn, có thể lộ dịch vụ và Mailpit nhận thư đặt lại mật khẩu. `setup.sh` hiện yêu cầu có UFW, đặt mặc định chặn inbound, chỉ mở các cổng dịch vụ trên `tailscale0` và dừng nếu thiếu UFW; UI Mailpit bind `127.0.0.1`. **Đã làm một phần:** còn phải xác minh `ufw status verbose`, `SMTP_URL`, compose đang chạy trên Node 3 và chính sách bind Postgres thực tế. **Đóng 30/12, không lộ:** node-03 không chạy `infra/prod`, không có Mailpit; Postgres chỉ nghe 127.0.0.1 và WireGuard; từ ngoài 1025/8025/5432/6379/8443 đều không vào được.
- [ ] **D2 role DB theo ADR 0002 chưa có hiệu lực** (needs_validation): migration và ingest/analytics vẫn dùng role quản trị `$DB_USER` (`docs/18-vps-linux-setup.md:127-134`, `:337`, `:348`); web đã chuyển sang `hm_web` (`docs/18:198-216`, `compose.yaml:53-54`, migration `0021_app_role_grants.sql`). `infra/vps` đã tách `EnvironmentFile` theo unit (`.env.gateway`, `.env.pipeline`, `.env.rt`, `.env.alerter`, `.env.runtime`), nhưng file pipeline vẫn chứa role quản trị; `infra/prod/systemd` vẫn dùng chung một `.env` cho mọi unit. Kiểm role trong `WEB_DATABASE_URL` prod; chuyển ingest/analytics sang role `hm_*` riêng và tách `.env` cho `infra/prod`. **Đã làm một phần:** web dùng `hm_web`, migration 0021 grant sequence, `infra/vps` tách env; còn role ingest/analytics và env `infra/prod`. **30/12: mã và tài liệu xong**, `c01bd21` (đã merge, CI xanh run 52677146431), **đã deploy 30/12 16:27** (run `52720784302`). Không thiếu quyền nào nên không có migration 0025; 1884 test Python đạt dưới role riêng. Còn: chuyển thật trên node-03 theo `docs/18` mục "Chuyển máy đang chạy sang role riêng", sau khi deploy bản này, ngoài 10:05-19:00 ngày giao dịch và 02:00-04:30.
- [x] **GW-03 WS không trần kết nối**: đã thêm token WS một lần (`jti` + Redis `SETNX`), đóng socket khi token hết hạn (client nối lại với token mới), trần 20 kết nối/IP và rate-limit 20 tin `sub`/giây; trần tổng 5000 và `sub_cap` 200 giữ nguyên.
- [x] **Hardening (gom một đợt):** web bind `127.0.0.1` mặc định (`compose.yaml` opt-in `HOST=0.0.0.0`), `ProtectSystem=full` cho `infra/vps`, gateway đọc journal qua `SupplementaryGroups` thay vì thêm user vào nhóm; RLS + quota 20 job/ngày cho `app.jobs` (`0023`); trần response VCI 8 MiB; image dev pin; GitHub Actions ghim SHA; secret WS riêng `HM_WS_SECRET`; WS proxy allowlist; sign-up trùng email trả response chung (không gửi thêm mail); quota khách theo IP.
- [ ] **VL-DEMO-ENUM** (Low): seed demo + ví dụ `DEMO_PASSWORD` cố định trong `docs/18`, và sign-up trả `USER_ALREADY_EXISTS` cho phép liệt kê email. Bỏ demo khỏi prod, dùng mật khẩu ngẫu nhiên, trả lời chung cho sign-up. **30/12: phần chính xong**, `c01bd21` (đã merge, CI xanh run 52677146431), **đã deploy 30/12 16:27** (run `52720784302`). Đăng ký email trùng nay trả về giống hệt email mới (bản trước còn lộ qua trường `role` và ký tự NUL). Demo trên production phải bật cờ riêng, mật khẩu yếu bị từ chối. Đường dò "đăng ký rồi đăng nhập" (403/401) đã bịt theo Chung chốt 30/12: cả hai trả 401 giống hệt. Còn: kiểm production có user demo không.
- [x] **VL-CI-AUDIT** (Low): thêm `pnpm audit --prod`, `govulncheck` và OSV-Scanner vào CI; hiện chỉ lint/test. **Xong 30/12** (`c01bd21`): job `Dependency audit` chạy lần đầu đã xanh, chặn lỗ hổng high có bản vá và thư viện dính mã độc; vá vite 8.3.7, cross-spawn 7.1.2, Go 1.26.12.
- [ ] **VL-ENTITLEMENT** (Medium, design): tier đã đọc `app.subscriptions` (`owner_id` TEXT từ `0002`) và có `HM_DEFAULT_TIER` cho self-host. Paywall vẫn chưa có hiệu lực vì chưa có billing; còn kiểm lại shaping/limit ở gateway và hạn mức một nguồn (`12` Q9). **30/12: đã đánh giá**, không thấy cách client tự nâng gói; sửa 3 lỗi nhỏ, `c01bd21` (đã merge, CI xanh run 52677146431), **đã deploy 30/12 16:27** (run `52720784302`). Còn mở, xử lý khi làm billing: Hỏi AI đọc điểm mọi mã cho Free; số bộ lọc lưu chưa chặn ở server; alerter không xét gói sau khi hạ gói; cách chọn subscription; agent theo lịch luôn chạy gói Free; `anon.server.ts` tin phần tử đầu của X-Forwarded-For nên khách có thể giả IP để đặt lại hạn mức; hạn mức chép tay ở 3 nơi.
- [x] **VL-QUOTA-GUEST** (Low): quota khách giờ đếm theo IP (`server/anon.server.ts`, dùng cho Hỏi AI và lượt mở mã), không còn tin cookie `hm_anon` do client tự đặt.

## Rủi ro chính & phương án

| Rủi ro | Xác suất | Ảnh hưởng | Phương án |
|---|---|---|---|
| Nguồn free chặn IP / đổi API | Cao | Cao | ACL + ≥ 2 adapter mỗi capability + raw replay + canary. Egress IP cố định |
| Chưa có quyền downstream data cho dịch vụ public | **Cao** | **Rất cao** (chặn public) | Xin xác nhận theo từng provider/key/use case; song song báo giá datafeed. Không phát dữ liệu trước khi có quyền phù hợp |
| Mốc kết thúc SSI FastConnect V2 chưa được xác minh lại | Chưa rõ | Trung bình | Không dựa vào ngày tắt trong khảo sát cũ; xác nhận changelog/SSI trước khi chọn phiên bản, ưu tiên adapter tách phiên bản |
| Rủi ro pháp lý tư vấn đầu tư | Trung bình | Rất cao | Định vị là "công cụ" (không thuê luật sư, chủ dự án chốt 2026-12-11), disclaimer, không cá nhân hóa |
| Chất lượng tín hiệu kém → churn | Trung bình | Cao | Backtest minh bạch, version mô hình, A/B trọng số |
| Quá tải 9:00 mở phiên | Trung bình | Trung bình | Pre-warm, singleflight, coalescing WS, load test 5k user trước Phase 2 |
| Dev đa ngôn ngữ chậm | Trung bình | Trung bình | Contract-first + codegen. Giữ Python chỉ ở batch/analytics |

## Định nghĩa "Done" chung

- Có test (unit cho ACL/translator bằng fixture; integration cho BFF với testcontainers)
- Có metric + log có trace_id
- Contract cập nhật + codegen đã commit
- Đã kiểm tra UI khi dữ liệu `stale/degraded/missing`
