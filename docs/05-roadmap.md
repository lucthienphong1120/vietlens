# 05 · Roadmap & Planning

> Giả định: 1–2 dev full-stack (bạn + 1 người), làm việc theo sprint 2 tuần. Có thể co giãn theo nguồn lực.

> **Phase 0–1 được thay bằng lộ trình S1–S4 trong [06-upgrade-plan.md](06-upgrade-plan.md) §5**: nâng cấp dần trên UI `apps/web/` có sẵn, không dựng lại frontend. Phase 2–5 giữ nguyên.
>
> **Trạng thái 30/11/2026:** UI cho gần như mọi tính năng đến Phase 4 đã có trên snapshot (`11-web-as-built.md`). Các checkbox dưới đây đo **phần backend/dữ liệu thật**, không phải UI. Rà soát nguồn API cập nhật ở `08-api-providers.md` và `16-provider-selection.md`. Việc kiến trúc kế tiếp: `12-architecture-exploration.md`.

## Phase 0 · Foundation (Tuần 1–3)

**Mục tiêu:** monorepo chạy được end-to-end với dữ liệu thật của 1 mã.
- [x] Tạo monorepo: `apps/web` (move frontend hiện có), `services/gateway`, `services/py`, `packages/contracts`, `infra/docker-compose.yml` (commit `575316c`)
- [x] `Taskfile.yml`: `task infra:up` (postgres+timescale, redis, nats, minio, mailpit), `task dev` (web + gateway), `task test`, `task lint`. Chưa chạy thử `infra:up` trên máy dev
- [ ] Contracts + codegen (Go/Py/TS) cho `Symbol, Bar, Quote`: **schema xong** (12 schema + OpenAPI + `entitlements.yaml`, có `contracts:check`); codegen chưa nối (`12` Q10)
- [ ] Migrations: `symbols, ohlcv_daily, trading_calendar, users, sessions`: bảng thị trường đã có trong `0001_init.sql`; bảng người dùng chờ `12` Q2
- [x] Rà soát tài liệu API và tình trạng adapter (DNSE, SSI, TCBS, FHSC, Vnstock/VCI/KBS, FiinGroup). Kết quả ở `08-api-providers.md` và `16-provider-selection.md`
- [ ] **Spike kiểm thử thực tế** với key thật, theo checklist ở `08-api-providers.md` §5. Ưu tiên quyền/quota, DNSE negotiated streams, SSI rate-limit/adjusted price, TCBS token/key lifecycle, FHSC fundamentals/flows và VCI quality. Cập nhật `04-data-sources.md`
- [ ] **Gửi văn bản hỏi DNSE, SSI, TCBS và FHSC** về quyền hiển thị dữ liệu cho người dùng cuối: phí, điều kiện, dữ liệu đã xử lý và phạm vi key. Song song, xin báo giá datafeed (FiinGroup / nhà cung cấp khác)
- [ ] **Gặp luật sư** về tư vấn đầu tư, bản quyền dữ liệu, market data license của HOSE/HNX/VNX và ToS của Vietcap/KBS (chạy song song, không chặn dev nội bộ, nhưng **chặn việc public**)
- [ ] CI: lint + test 3 ngôn ngữ, kiểm tra codegen (lệnh đã có trong `Taskfile.yml`, chưa có pipeline CI)
- [ ] Chốt ADR cho `12` Q1, Q2, Q10 và làm lát cắt dọc đầu tiên (`12` §4)

**Done khi:** `/dashboard/co-phieu/HPG` hiển thị nến ngày thật từ Postgres qua Go BFF.

## Phase 1 · Data Platform MVP (Tuần 4–8)

- [ ] Python ingest: chọn nguồn sau spike và xác nhận quyền. Hiện adapter VCI là nguồn runtime chính; chưa có SSI/KBS/TCBS/FHSC adapter. Đối soát EOD, corporate actions/adjusted price, financials, ratios và flows trước khi coi coverage/history là đạt
- [ ] Raw zone (MinIO) + replay
- [ ] Gateway: Adapter #1 + ACL + validator + tiered cache + singleflight + breaker + fallback DB
- [ ] Analytics: indicators, RRG ngành (ICB L2), 6 điểm chuyên viên v1 (rule-based), Early Score, trade plan, market regime
- [ ] BFF: `overview`, `sectors/waves`, `desk`, `radar`, `stocks/{sym}`
- [ ] Frontend: `gatewaySource` + server fn thay `snapshotSource` (`12` Q1), đọc qua TanStack Query (`12` Q6). Badge độ tươi (`Freshness`) đã có, chỉ cần `meta` thật
- [ ] Admin tối thiểu: trang ingestion runs + provider health

**Done khi:** toàn bộ dashboard hiện có chạy bằng dữ liệu thật EOD, ETL đêm tự chạy và xong trước 06:00.

## Phase 2 · Realtime + Alerts (Tuần 9–13)

- [ ] Kiểm chứng `ingest-rt` DNSE WebSocket: pool hiện giảm capacity theo `subscriptions_max` từ auth hoặc lỗi vượt cap; kiểm thử live 100/200, phân bố channel×symbol, dữ liệu thiếu khi đổi plan và fallback REST. Còn reconnect sau server close, chưa có proactive make-before-break rotation. Sau đó kiểm tra luồng → NATS → Redis + nến 1m
- [ ] WS hub + bảng giá realtime (F-52), Tổng quan realtime
- [ ] Adapter thứ hai chỉ sau khi chọn provider và xác nhận quyền; SSI V3 / FHSC / TCBS / KBS là các ứng viên chưa tích hợp. Sau đó xây fallback chain, reconcile và kiểm tra chất lượng
- [ ] Alerter: rule engine (vượt pivot + vol, chạm vùng mua, thủng SL, đổi pha ngành), dedupe, outbox
- [ ] Notify: email + Telegram bot + Web Push
- [ ] Radar intraday
- [ ] Tin tức: crawler + gắn mã + sentiment v1
- [ ] Tách `alerts`/`notify` khỏi workspace blob thành bảng để alerter đọc được (`12` Q3)

**Done khi:** chaos test trong staging: tắt DNSE thì giá vẫn cập nhật qua REST fallback < 10s, UI hiện "trễ".

## Phase 3 · Monetization (Tuần 14–17)

- [ ] Entitlements (`entitlements.yaml`) + shaping ở BFF + gating trên UI. **UI khóa + CTA đã có**; còn: tier từ subscription, hạn mức một nguồn (`12` Q9), bộ đếm lượt phía server
- [ ] Thanh toán PayOS/SePay (VietQR) + VNPay. Webhook idempotent, gia hạn, hóa đơn điện tử
- [ ] Trial 7 ngày Pro, mã giảm giá, referral
- [ ] Trang `/ma/{SYMBOL}` + `/nganh/{slug}` SEO (SSR + CDN cache) + sitemap
- [ ] Market Brief email hằng ngày
- [ ] Disclaimer và câu chữ đã duyệt pháp lý
- [x] Đổi giá landing sang VND theo `01-product-spec.md` §4 (UI; giá vẫn viết trong `features/landing/plans.ts`, chưa đọc từ server)

**Done khi:** user có thể tự thanh toán, nâng gói và nhận đúng quyền trong < 1 phút, không cần thao tác tay.

## Phase 4 · Pro/Max depth (Tuần 18–24)

- [ ] Screener builder (F-41), preset trọng số (F-31)
- [ ] Backtest tín hiệu (F-43) + trang công khai "Hiệu suất tín hiệu"
- [ ] Paper trading (F-73), báo cáo hiệu suất (F-74)
- [ ] Vĩ mô (F-61), so sánh mã (F-51), intraday chart cho Max
- [ ] Zalo OA, webhook alerts
- [ ] Trợ lý AI thật: engine Hỏi AI phía server (`12` Q7), Agents có scheduler + worker (`12` Q8)

## Phase 5 · Team & Scale (sau tuần 24)

- [ ] Workspace nhóm, phân quyền, xuất PDF/Excel, Public API + API key
- [ ] Ký hợp đồng data vendor trả phí, đưa vendor lên làm primary
- [ ] Mobile app (React Native/Expo) dùng lại BFF + WS
- [ ] Mô hình điểm số v2 (học máy, có kiểm định out-of-sample)

## Rủi ro chính & phương án

| Rủi ro | Xác suất | Ảnh hưởng | Phương án |
|---|---|---|---|
| Nguồn free chặn IP / đổi API | Cao | Cao | ACL + ≥ 2 adapter mỗi capability + raw replay + canary. Egress IP cố định |
| Chưa có quyền downstream data cho dịch vụ public | **Cao** | **Rất cao** (chặn public) | Xin xác nhận theo từng provider/key/use case; song song báo giá datafeed. Không phát dữ liệu trước khi có quyền phù hợp |
| Mốc kết thúc SSI FastConnect V2 chưa được xác minh lại | Chưa rõ | Trung bình | Không dựa vào ngày tắt trong khảo sát cũ; xác nhận changelog/SSI trước khi chọn phiên bản, ưu tiên adapter tách phiên bản |
| Rủi ro pháp lý tư vấn đầu tư | Trung bình | Rất cao | Luật sư ngay Phase 0, định vị là "công cụ", disclaimer, không cá nhân hóa |
| Chất lượng tín hiệu kém → churn | Trung bình | Cao | Backtest minh bạch, version mô hình, A/B trọng số |
| Quá tải 9:00 mở phiên | Trung bình | Trung bình | Pre-warm, singleflight, coalescing WS, load test 5k user trước Phase 2 |
| Dev đa ngôn ngữ chậm | Trung bình | Trung bình | Contract-first + codegen. Giữ Python chỉ ở batch/analytics |

## Định nghĩa "Done" chung

- Có test (unit cho ACL/translator bằng fixture; integration cho BFF với testcontainers)
- Có metric + log có trace_id
- Contract cập nhật + codegen đã commit
- Đã kiểm tra UI khi dữ liệu `stale/degraded/missing`
