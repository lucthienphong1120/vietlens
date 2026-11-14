# 12 · Khám phá kiến trúc: điều đã chốt, câu hỏi mở, lát cắt đầu tiên

> Phiên bản: v0.1 · 07/11/2026 · Trạng thái: **mở để thảo luận**.
> Bối cảnh: UI web đã xong ([11-web-as-built.md](11-web-as-built.md)), backend mới là khung (`02` §0). Tài liệu này gom mọi quyết định kiến trúc còn treo thành danh sách có thứ tự, kèm phương án và khuyến nghị, để chốt từng cái bằng ADR trước khi code.
> Mỗi câu hỏi khi đã chốt thì ghi thành ADR trong `docs/adr/` (mẫu ở §5) và cập nhật cột "Trạng thái" ở §2.

## 1. Đã chốt, không mở lại trừ khi có dữ kiện mới

| # | Quyết định | Nguồn |
|---|---|---|
| K1 | Không khớp lệnh, không giữ tiền. Thay Matching Engine bằng Signal & Alert Engine + paper trading | `02` §1 |
| K2 | **TanStack Start là BFF-Edge public duy nhất** (session, entitlement, billing, workspace, SSR). **Go là Data Gateway nội bộ** (market data đã shape theo tier, cache, breaker, WS hub) | `06` §2 |
| K3 | Precompute mọi phân tích vào Postgres. Request của user không bao giờ kích hoạt gọi ra nguồn free | `02` §4 |
| K4 | Contract-first (`packages/contracts`) + ACL theo năng lực, không theo nhà cung cấp | `03` §1 |
| K5 | Token nội bộ web → Gateway: header `X-HM-Token`, HS256, claims `iss/aud/sub/tier/exp`, lệch đồng hồ ±30s | `02` §0, `services/gateway/README.md` |
| K6 | Shaping theo gói làm ở Gateway, cache key có tier (`v1:stock:{SYM}:{tier}`). Khối bị khóa trả `{locked:true}` | `03` §5.3 |
| K7 | Không dùng thư viện vnstock. Adapter VCI/KBS viết clean-room | `08` §3 |
| K8 | Schema thị trường chỉ có một nguồn sự thật: `db/migrations` | `02` §3 |
| K9 | Nhãn domain và công thức theo phương pháp v0.2 | `10` |
| K10 | Pro không có intraday; Max có nến 1 phút (D1). Theme sáng bật mặc định (D3) | `09` §7 |
| K11 | Web đọc dữ liệu qua TanStack Query: `queryOptions` dùng chung cho loader và component, cache L0 ở trình duyệt (chốt 07/11/2026) | §2 Q6 |

## 2. Câu hỏi mở (ADR backlog)

Thứ tự là thứ tự nên chốt: câu trên chặn câu dưới hoặc chặn lát cắt đầu tiên (§4).

| # | Câu hỏi | Chặn | Trạng thái |
|---|---|---|---|
| Q1 | Web gọi Gateway thế nào, và chặn snapshot khỏi bundle client ra sao | Lát cắt đầu tiên | [ADR 0001](adr/0001-web-goi-gateway-qua-server-fn.md) · Chấp nhận 08/11/2026 |
| Q2 | Postgres dùng chung: ai sở hữu bảng nào, công cụ migration nào | Q3, R4 | [ADR 0002](adr/0002-postgres-mot-db-hai-schema.md) · Chấp nhận 08/11/2026 |
| Q3 | Workspace: giữ blob JSON hay tách bảng | Alerter, Agents | Mở |
| Q4 | Các trang cần "toàn bộ vũ trụ mã" (`MarketContext`) khi có 1.600 mã | S3 | Mở |
| Q5 | Đường realtime tới browser | Phase 2 | Mở |
| Q6 | Có dùng TanStack Query không | S3 | **Đã chốt: dùng** (07/11) |
| Q7 | Hỏi AI: kịch bản, precompute hay gọi LLM theo yêu cầu | Phase AI | Mở |
| Q8 | Agents chạy ở đâu | Phase AI | Mở |
| Q9 | Một nguồn sự thật cho hạn mức gói + chốt số lệch | Phase 3 | Mở |
| Q10 | Codegen contracts: công cụ, thời điểm nối | S3 | [ADR 0003](adr/0003-codegen-tu-contracts.md) · Chấp nhận 08/11/2026 (chỉ phần TS) |
| Q11 | Mô hình sở hữu dữ liệu cho Team (F-80) | Q3 | Mở |
| Q12 | Topology deploy, IP egress cố định | Phase 2 | Mở |
| Q13 | Nguồn dữ liệu thật dùng cho dev trước khi có giấy phép | S3 | Làm một phần: VCI qua `task ingest:slice` (8 mã, nội bộ); spike `08` §5 chưa chạy |
| Q14 | Adapter đa nguồn: năng lực nào chạy ở Go hay Python, thứ tự nguồn, mapping dùng chung | S3 (adapter đầu tiên) | [ADR 0004](adr/0004-adapter-da-nguon.md) · Chấp nhận 08/11/2026 (VCI trước KBS) |

### Q1 · Web ↔ Gateway

**Hiện trạng:** loader gọi thẳng `market.*`, chạy cả ở client (`11` §4.5).

**Khuyến nghị:**
- Thêm `apps/web/src/lib/market/api.ts`: mỗi phương thức `MarketSource` có một `createServerFn` tương ứng. Loader và component chỉ gọi các server fn này.
- Trong server fn: đọc session → tier từ subscription → ký `X-HM-Token` → `gatewaySource` gọi `/internal/v1/*`. `snapshotSource` vẫn là cài đặt thứ hai (dev offline, test), chọn bằng `HM_MARKET_SOURCE`.
- Chặn import `lib/market/snapshot` và `src/data/*` từ code client (ESLint `no-restricted-imports` hoặc kiểm tra bundle sau build).
- Trang cổ phiếu bỏ cơ chế "SSR bản Free rồi client tải lại" (`useTierPage`), vì loader đã biết tier.

**Cần kiểm chứng:** độ trễ thêm của một hop (server fn → Gateway) khi SSR; cách TanStack Start dedupe server fn khi điều hướng nhanh.

### Q2 · Sở hữu schema Postgres

**Phương án:**
- (a) Một DB, hai schema: `app` (web sở hữu: users, sessions, subscriptions, payments, workspace, alert_rules…) và `mkt` (gateway sở hữu: symbols, ohlcv, scores…). Mỗi schema một công cụ migration (Drizzle cho `app`, goose cho `mkt`).
- (b) Một công cụ migration duy nhất (goose) cho cả hai schema, web dùng Drizzle chỉ như query builder.
- (c) Hai DB tách biệt.

**Khuyến nghị (b):** một thư mục migration, một thứ tự áp dụng, CI đơn giản. Drizzle chỉ dùng để query có kiểu, hoặc bỏ hẳn nếu `pg` + SQL viết tay đủ dùng. `02` §3 đã chọn "migrations là nguồn sự thật duy nhất", (b) giữ được nguyên tắc đó.

**Hệ quả:** alerter (Go) đọc `app.alert_rules` qua một view/role chỉ đọc, không ghi. Ghi luôn đi qua web.

### Q3 · Workspace blob hay bảng

Blob hiện tại (`11` §7.2) rất hợp cho UI: một lần đọc, khóa lạc quan, Zod kiểm toàn bộ. Nhưng alerter cần "mọi rule đang bật cho mã X", notifier cần kênh đã liên kết, scheduler cần agent đến giờ chạy.

**Khuyến nghị: tách theo người tiêu thụ.**

| Nhóm | Lưu ở | Lý do |
|---|---|---|
| `watchlist`, `trades`, `journal`, `settings`, `comparisons` | Giữ trong blob | Chỉ web dùng; logic kiểm tra lịch sử giao dịch cần nhìn toàn bộ |
| `alerts` | Bảng `alert_rules` (+ `alert_deliveries`) | Alerter truy vấn theo symbol; `fired`, `firedAt` do backend ghi |
| `notify` | Bảng `notify_channels`, `notify_prefs` | Notifier cần; liên kết Telegram/Zalo cần token riêng, không nằm trong blob người dùng xuất ra |
| `agents`, `agentRuns` | Bảng `agents`, `agent_runs` | Scheduler đọc, worker ghi kết quả |
| `screens` | Blob, trừ `notify=true` thì sinh rule tương ứng | Bộ lọc chỉ chạy ở server khi có thông báo |

Web gọi CRUD riêng cho các nhóm đã tách (server fn), không qua `saveWorkspace`. Watchlist cũng nên sớm có bảng vì alerter và bảng giá theo watchlist cần nó (cân nhắc ở ADR).

### Q4 · Trang toàn vũ trụ mã

`loadMarketContext()` gửi toàn bộ hàng + ngành cho 10 trang. Với 1.600 mã thì không ổn.

**Khuyến nghị:** thay bằng truy vấn theo màn:

| Màn | Thay bằng |
|---|---|
| Bộ lọc | `POST /screen { criteria }` chạy ở Gateway trên `scores_daily`, phân trang |
| Bảng giá | `quotes(symbols)` theo watchlist/ngành/rổ + WS |
| Chiến lược | `regime()` + `sectorWaves()` + top ứng viên (đã có ở `desk`) |
| So sánh | `stock(sym)` × 2–4 + `fundamentals(sym)` |
| Cảnh báo, Agents | danh sách mã của user + `symbolSearch` |
| Hỏi AI | engine phía server tự lấy dữ liệu (Q7) |
| Danh mục, Nhật ký | `quotes(symbols trong danh mục)` |

Thêm một endpoint nhẹ `universe` (mã, tên, sàn, ngành) cache dài hạn cho palette và ô tìm mã.

### Q5 · Realtime tới browser

**Phương án:** (a) browser mở WS thẳng tới Go hub qua reverse proxy cùng domain (`/ws`), token ngắn hạn do server fn cấp; (b) SSE qua TanStack server; (c) polling.

**Khuyến nghị (a)**, đúng `06` §2. Giữ (c) làm fallback khi WS lỗi. Cần chốt định dạng message (snapshot gộp 4 msg/s mỗi mã, `03` §5.4) và cách Free nhận trễ 15 phút.

### Q6 · TanStack Query

**Đã chốt (07/11/2026): dùng TanStack Query (`@tanstack/react-query`) cho dữ liệu của web.** Hiện app chưa cài; mọi trang đang dùng loader.

Cách dùng:
- Mỗi màn có một `queryOptions` (key + `queryFn` là server fn của Q1). Loader gọi `queryClient.ensureQueryData(...)` để SSR có dữ liệu; component đọc bằng `useSuspenseQuery(...)`. Cache được dehydrate vào HTML và hydrate ở client nên không nháy loading.
- Cache L0 ở trình duyệt (`03` §3.1): `staleTime` theo loại dữ liệu (`03` §3.2), `refetchInterval` cho Radar theo chu kỳ của gói và cho bảng giá khi WS rớt.
- Realtime (Q5): message WS ghi vào cache bằng `queryClient.setQueryData`, không có store riêng.
- Thao tác ghi (workspace, cảnh báo, agents, Hỏi AI) dùng `useMutation` rồi invalidate key liên quan. Khóa lạc quan theo `revision` của workspace giữ nguyên.
- Key đề xuất: `["overview"]`, `["desk", query]`, `["stock", sym]`, `["bars", sym, tf]`, `["quotes", symbols]`, `["workspace"]`. Tier không nằm trong key: đăng nhập, đăng xuất hoặc đổi gói thì `queryClient.clear()`.

Chuyển dần theo từng trang cùng lúc nối `gatewaySource` (bắt đầu từ trang cổ phiếu trong lát cắt đầu tiên, §4), không chuyển hàng loạt.

### Q7 · Hỏi AI

Seam đã có (`AiResponse`, `11` §8). Ba phương án:

| Phương án | Ưu | Nhược |
|---|---|---|
| (a) Giữ engine quy tắc, chuyển lên server | Rẻ, tất định, đúng `02` §7 | Câu hỏi tự do trả lời kém |
| (b) Precompute: mỗi đêm sinh sẵn nhận định cho từng mã/ngành; engine quy tắc ghép lại | Rẻ, kiểm duyệt được nội dung | Không trả lời câu hỏi ngoài kịch bản |
| (c) LLM theo yêu cầu, chỉ được dùng dữ liệu nội bộ qua tool (scores, regime, BCTC), trả về `AiResponse` | Trải nghiệm tốt nhất | Chi phí theo lượt, rủi ro pháp lý "tư vấn cá nhân hoá" cao hơn, cần kiểm soát nội dung |

**Khuyến nghị:** làm (a) + (b) trước. Mở (c) sau khi luật sư duyệt câu chữ (`01` §8), có hạn mức theo gói và ngân sách token. Nếu chọn (c) thì phải sửa nguyên tắc ở `02` §7.

### Q8 · Agents

**Khuyến nghị:** worker Python (arq, cùng hạ tầng với ingest) đọc bảng `agents`, lên lịch theo trường `when` (chuẩn hoá thành cron hoặc trigger sự kiện như `ingest.completed`, `financials.published`), ghi `agent_runs`, gửi kết quả qua outbox → notifier. Cần chuẩn hoá `when` từ chuỗi tự do thành cấu trúc trước khi làm.

### Q9 · Hạn mức gói

Hạn mức đang rải ở 6 chỗ trong UI (`11` §5) và lệch spec. **Cần chốt số:**

| Hạng mục | UI hiện tại | Spec `01` §4.2 / `entitlements.yaml` |
|---|---|---|
| Bộ lọc đã lưu | 1 / 10 / 50 | 0 / 3 / 30 |
| Hỏi AI | Free 10 câu/ngày, chỉ chế độ nhanh | Chưa có |
| Agents | 1 / 5 / 20 | Chưa có |
| Cảnh báo | 3 / 30 / 200 | 3 / 30 / 200 (khớp) |

Sau khi chốt: `entitlements.yaml` là nguồn duy nhất → sinh `entitlements.ts` cho web và Go struct cho gateway (Q10). Bộ đếm lượt chuyển lên server.

### Q10 · Codegen

**Khuyến nghị:** nối trước khi viết `gatewaySource`, vì đó là lúc types web, Go, Python bắt đầu phải khớp thật. Công cụ theo `02` §3 (openapi-typescript, oapi-codegen hoặc go-jsonschema, datamodel-code-generator). Trước đó cần sửa `bff.openapi.yaml` cho khớp `MarketSource` (`11` §10 mục 7).

### Q11 · Team

Đặt `owner_id` (user hoặc team) cho các bảng của user ngay từ đầu, dù chưa làm Team. Rẻ bây giờ, đắt khi migrate sau.

### Q12 · Deploy

Ràng buộc đã biết: ingest và realtime cần IP egress cố định (`02` §9), không chạy trên serverless. Đủ để chọn ở Phase 2: một VPS/Hetzner chạy compose cho data plane + web, hoặc Fly.io có static egress. Chưa cần quyết ngay.

### Q13 · Dữ liệu thật cho dev

Chặn bởi spike `08` §5 và văn bản xin phép DNSE/SSI. Trong lúc chờ, lát cắt đầu tiên (§4) có thể nạp EOD lịch sử của vài mã từ một nguồn bất kỳ đã kiểm tra được, chỉ dùng nội bộ.

### Q14 · Adapter đa nguồn

Thiết kế ACL + Adapter cho Go đã có (`03` §1.1–1.4) và khung code ở `services/gateway/internal/provider` (port, phân loại lỗi, registry, aggregator, breaker; 4 adapter còn là stub). Phần chưa chốt:

- **Chia Go/Python theo kiểu tải:** Go chỉ giữ realtime và quote theo yêu cầu; mọi việc theo lô là adapter Python. Chỉ năng lực `Quotes` có bản ở cả hai ngôn ngữ. Ma trận đầy đủ: `03` §1.5.
- **Thứ tự nguồn bằng cấu hình** (`packages/contracts/providers.yaml`), admin ghi đè tạm qua NATS KV: `03` §1.6.
- **Cấu trúc adapter Python** (`horsemoon_ingest/providers/`), cùng mô hình client → DTO → translator → validator: `03` §1.7.
- **Mapping và golden fixture dùng chung** ở `packages/contracts/{mappings,fixtures}`: `03` §1.8.
- **Canonical còn thiếu** phải thêm trước khi viết adapter: `corporate-action`, `financial-item`, `company`, `holder`, `flow-day`, `macro-point`.

**Khuyến nghị:** chốt cách chia Go/Python và vị trí mapping trước adapter đầu tiên. Thứ tự nguồn trong ma trận chỉ là mặc định, spike (`08` §5) sẽ chỉnh lại.

## 3. Dọn dẹp nên làm trước khi code kiến trúc

Việc nhỏ, giảm nhiễu khi refactor:

- [ ] Bỏ phần dữ liệu trong `lib/market.ts`, chỉ giữ format (hoặc gộp vào `lib/format.ts`); chuyển Tin tức, Nhật ký, TradeForm sang `MarketSource` (`11` §4.4).
- [ ] Thêm `newsArticle(slug)` vào `MarketSource`; sửa `bff.openapi.yaml` cho khớp interface.
- [x] Xoá `src/data/charts/*.json`, `index-chart.json` (không còn dùng, ~400k dòng) và phần tương ứng trong `scripts/fixture-methodology-v02.py`.
- [x] Bỏ dependency không dùng (`openai`, `drizzle-orm`) hoặc ghi rõ lý do giữ.
- [x] Thêm `hoi-ai`, `agents`, `so-sanh` vào `scripts/verify.mjs`.
- [ ] Tạo `packages/contracts/model-params.yaml` (tham số phương pháp, `10` §0) hoặc sửa tham chiếu.
- [ ] Gom hạn mức theo gói về một module đọc từ `entitlements.yaml` (sau khi chốt Q9).

## 4. Lát cắt dọc đầu tiên (đã làm 08/11/2026)

Trạng thái theo bước: 1 xong; 2 xong (VCI, 8 mã, `task db:reset` + `task ingest:slice`); 3 xong (`store/postgres.go`); 4 xong phần TS (Go và Python hoãn); 5 xong (`api.ts`, `gateway.ts`, `HM_MARKET_SOURCE`); 6 xong một phần (tier từ cookie `hm_demo_tier`, chưa có bảng `subscriptions` được đọc; `useTierPage` đã bỏ); 7 xong với `check:bundle` và `task smoke:gateway`, Playwright vẫn chạy ở chế độ snapshot.

**Mục tiêu:** chứng minh toàn bộ đường đi với dữ liệu thật ở quy mô nhỏ, trước khi mở rộng sang 1.600 mã.

> `/dashboard/co-phieu/HPG` hiển thị **nến ngày thật** và **kế hoạch giao dịch shape theo gói đọc từ session**, đi qua: Postgres → Gateway `/internal/v1/stock/HPG` + `/bars` → server fn → loader SSR. `snapshotSource` vẫn chạy cho mọi trang khác.

| Bước | Việc | Phụ thuộc |
|---|---|---|
| 1 | Chấp nhận ADR 0001–0004 (`adr/`) | — |
| 2 | `task infra:up` + `task db:migrate`; nạp `symbols` + `ohlcv_daily` cho 5–10 mã (script một lần) | Q13 (nguồn nào cũng được, nội bộ) |
| 3 | Gateway: `store` Postgres (pgx) thay `Memory` cho `stock` và `bars` | 2 |
| 4 | Contracts: sửa OpenAPI, nối codegen TS + Go cho `StockView`, `Bar`, `Meta` | Q10 |
| 5 | Web: `lib/market/api.ts` (server fn) + `gatewaySource` cho `stock`, `bars`; `HM_MARKET_SOURCE=gateway` | 3, 4 |
| 6 | Web: tier lấy từ session (bảng `subscriptions` tối thiểu, mặc định `free`); bỏ `useTierPage` | Q2 |
| 7 | Test: contract test Gateway ↔ fixture; Playwright cho trang cổ phiếu ở cả hai source; kiểm tra bundle client không chứa số kế hoạch | 5, 6 |

**Done khi:** `HM_MARKET_SOURCE=gateway pnpm dev` mở được HPG với nến thật; tài khoản Free không thấy số kế hoạch trong HTML, payload hay bundle; tắt Gateway thì trang hiện `ErrorState` cho khối nến thay vì vỡ.

Sau lát cắt này mới làm tiếp theo `06` §5 (S3–S4): ingest EOD toàn thị trường, analytics v1, `desk`/`overview`/`sectors` từ Gateway, rồi Q3/Q4.

## 5. Mẫu ADR

File: `docs/adr/NNNN-ten-ngan.md`, đánh số tăng dần, không sửa ADR đã chấp nhận (viết ADR mới thay thế).

```markdown
# NNNN · <Tiêu đề quyết định>

- Trạng thái: Đề xuất | Chấp nhận | Thay thế bởi NNNN
- Ngày: dd/mm/yyyy
- Liên quan: Q<n> trong docs/12, <file/doc khác>

## Bối cảnh
<vấn đề, ràng buộc, dữ kiện đã kiểm chứng>

## Phương án
1. <A>: ưu / nhược
2. <B>: ưu / nhược

## Quyết định
<chọn gì, phạm vi áp dụng>

## Hệ quả
<việc phải làm, rủi ro, cái gì trở nên khó hơn>
```
