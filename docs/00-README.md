# VietLens · Bộ tài liệu dự án

> Cập nhật 11/12/2026 · VietLens là bản cá nhân phát triển tiếp từ Horsemoon theo giấy phép MIT. Rà soát nguồn API, giới hạn vận hành, quyền dữ liệu và tình trạng adapter nằm ở tài liệu 08 và 16.

## Đọc theo mục đích

| Muốn biết | Đọc |
|---|---|
| Sản phẩm làm gì, cho ai, bán gói nào | [01](01-product-spec.md) |
| **Web đang chạy thế nào, dữ liệu giả nằm ở đâu, seam nào để nối backend** | [11](11-web-as-built.md) |
| **Còn quyết định kiến trúc nào chưa chốt, làm gì trước** | [12](12-architecture-exploration.md) |
| Kiến trúc đích toàn hệ thống | [02](02-architecture.md) → [03](03-data-gateway.md) |
| Nguồn dữ liệu, giấy phép, API | [04](04-data-sources.md), [08](08-api-providers.md), [16](16-provider-selection.md) |
| Công thức phân tích | [10](10-analytics-methodology.md) |
| Kế hoạch | [06](06-upgrade-plan.md) (sprint S1–S4) → [05](05-roadmap.md) (Phase 2–5) |

## Danh sách tài liệu

| File | Nội dung | Trạng thái |
|---|---|---|
| [01-product-spec.md](01-product-spec.md) | Tầm nhìn, persona, **toàn bộ tính năng (F-xx)**, gói Free/Pro/Max/Team + ma trận entitlement, NFR, KPI, **rủi ro pháp lý** | v0.2, thêm Trợ lý AI (F-35, F-36) |
| [02-architecture.md](02-architecture.md) | Kiến trúc tổng thể, monorepo, trách nhiệm service, 3 luồng dữ liệu, data model, công nghệ, bảo mật | Thiết kế đích; §0 là hiện trạng |
| [03-data-gateway.md](03-data-gateway.md) | **Data Aggregation Gateway**: ACL + Adapter (kèm ma trận năng lực × nguồn, adapter Python, mapping dùng chung, checklist thêm nguồn §1.5–1.9), concurrency, cache nhiều tầng, circuit breaker + fallback, BFF (kèm code Go mẫu) | Thiết kế đích |
| [04-data-sources.md](04-data-sources.md) | Đánh giá nguồn dữ liệu VN, lịch cron, quy tắc dùng nguồn free | Chờ spike |
| [05-roadmap.md](05-roadmap.md) | Phase 0–5, rủi ro, Definition of Done | Phase 0 đang làm |
| [06-upgrade-plan.md](06-upgrade-plan.md) | Kế hoạch nâng cấp trên UI `apps/web/`: phân chia BFF (TanStack ↔ Go), `MarketSource`, nâng cấp từng trang, sprint S1–S4 | S1–S2 phần UI xong; S3 chưa bắt đầu |
| [07-artifacts-design-prompt.md](07-artifacts-design-prompt.md) | Prompt thiết kế UI/UX cho Artifacts: Main + A–E | Main, A, B, C đã dùng; D, E còn lại |
| [08-api-providers.md](08-api-providers.md) | Nghiên cứu DNSE, SSI, TCBS, FHSC, Vnstock/VCI/KBS và FiinGroup: endpoint, auth, rate limit, quyền dữ liệu, tình trạng code và checklist spike | Rà soát 30/11/2026; chưa kiểm thử live bằng credential |
| [09-ui-ux-handoff.md](09-ui-ux-handoff.md) | Bàn giao UI/UX: trạng thái từng màn, trạng thái toàn app (gói, độ tươi, theme), ánh xạ component, chênh lệch với spec, quyết định D1–D6 | Port xong toàn bộ dashboard |
| [10-analytics-methodology.md](10-analytics-methodology.md) | Phương pháp phân tích v0.2: nhãn chuẩn, nền/pivot, 6 nhà phân tích, hội tụ, Early Score, regime, trade plan, RRG, backtest | v0.2, snapshot đã khớp |
| [11-web-as-built.md](11-web-as-built.md) | ⭐ **Hiện trạng `apps/web/`**: bản đồ route, seam `MarketSource`, fixture còn lại, tier/entitlement, workspace, AI engine, test, nợ kỹ thuật | Mới |
| [12-architecture-exploration.md](12-architecture-exploration.md) | ⭐ **Quyết định đã chốt K1–K11, câu hỏi mở Q1–Q14 kèm khuyến nghị**, dọn dẹp trước khi code, lát cắt dọc đầu tiên, mẫu ADR | Mới, mở để thảo luận |
| [14-screeners-performance-accumulation-bounce.md](14-screeners-performance-accumulation-bounce.md) | Bộ lọc nhanh: Hiệu suất, Tích lũy, Hồi & Điều chỉnh — công thức, UI/UX, lỗi điều chỉnh giá cần sửa trước | v0.1 đề xuất, có prototype |
| [16-provider-selection.md](16-provider-selection.md) | So sánh hiện trạng, auth/token, giới hạn, coverage, chất lượng cần kiểm tra, quyền sử dụng và mức phù hợp của VCI, DNSE, TCBS, FHSC, SSI, Vnstock và FiinGroup | Rà soát tài liệu/mã ngày 30/11/2026; chưa kiểm thử API live |
| [17-comparable-repositories.md](17-comparable-repositories.md) | Đối chiếu bốn repo công khai gần VietLens, bài học áp dụng được và rủi ro không nên sao chép | Rà soát README/mã công khai ngày 30/11/2026 |
| [adr/](adr/README.md) | ADR cho từng câu hỏi ở `12`: 0001 web ↔ Gateway, 0002 Postgres hai schema, 0003 codegen, 0004 adapter đa nguồn, 0005 RRG theo mã | 5 ADR, tất cả đã chấp nhận (0003 chỉ phần TS) |

Mã nguồn liên quan:

| Đường dẫn | Vai trò |
|---|---|
| [../apps/web/](../apps/web/) | **UI chính thức** (TanStack Start). Mọi thay đổi UI làm tại đây |
| [../services/gateway/](../services/gateway/) | Go Data Gateway: đọc Postgres, cache/breaker, BFF `overview`, `stock`, `desk`, `radar`, `screeners`, `factors`, `admin`; adapter nguồn trong gateway vẫn là khung |
| [../services/py/](../services/py/) | Python ingest (VCI, DNSE, RSS, vĩ mô) + analytics (RRG, regime, scoring, screener, backtest, factor, brief) |
| [../packages/contracts/](../packages/contracts/) | JSON Schema, OpenAPI, `entitlements.yaml` |
| [../infra/](../infra/) | docker-compose cho Postgres/Timescale, Redis, NATS, MinIO, Mailpit |
| [../prototype/HorseMoon.jsx](../prototype/HorseMoon.jsx) | Bản thiết kế UI/UX gốc. **Đã port xong**; chỉ còn để tra cứu. Xem bằng cấu hình `horsemoon-artifact` trong `.claude/launch.json` |
| [../prototype/index.html](../prototype/index.html) | Phác thảo cũ màn Admin Data Gateway. Tham khảo khi làm `/admin` |

## Ba quyết định quan trọng nhất

1. **Bỏ Matching Engine** → thay bằng **Signal & Alert Engine** + paper trading (không cần giấy phép CTCK).
2. **Precompute mọi phân tích** vào Postgres. BFF chỉ đọc cache/DB, user không bao giờ kích hoạt request ra nguồn free.
3. **Contract-first** (`packages/contracts`) + ACL: đổi nguồn dữ liệu (free → trả phí) mà không phải sửa lõi.

Danh sách đầy đủ các quyết định đã chốt: [12](12-architecture-exploration.md) §1.

## Việc cần làm

**Kiến trúc:**
- [x] Review và chấp nhận ADR 0001–0005 → [adr/](adr/README.md)
- [x] Dọn dẹp trước khi code → [12](12-architecture-exploration.md) §3
- [x] Lát cắt dọc đầu tiên: trang HPG với nến thật qua Gateway, tier từ session → [12](12-architecture-exploration.md) §4
- [ ] Chốt số hạn mức gói còn lệch (Bộ lọc, Hỏi AI, Agents) → [12](12-architecture-exploration.md) Q9
- [ ] Nguồn dữ liệu thứ hai, raw zone/replay, thanh toán (việc pháp lý/xin quyền dữ liệu: bỏ, chủ dự án chốt 2026-12-11)

**Không phải code (chặn việc public):**
- [x] Rà soát tài liệu nhiều nguồn API và hiện trạng adapter → [08](08-api-providers.md), [16](16-provider-selection.md)
- ~~Xác nhận bằng văn bản quyền hiển thị/phân phối và chi phí với DNSE, SSI, TCBS, FHSC; xin báo giá data vendor~~ (bỏ, không cần, chủ dự án chốt 2026-12-11)
- [ ] Spike kiểm thử thực tế với key thật (checklist ở [08](08-api-providers.md) §5)
- ~~Hẹn luật sư: tư vấn đầu tư chứng khoán, bản quyền phân phối dữ liệu giá, và câu chữ của Trợ lý AI~~ (bỏ, không cần, chủ dự án chốt 2026-12-11)
- [ ] Chốt giá VND cho các gói
- [ ] Hiệu chỉnh các khoảng `ramp` của 6 nhà phân tích trên dữ liệu thật (sau spike) → [10](10-analytics-methodology.md) §5

**Đã xong:**
- [x] Dựng monorepo + commit đầu tiên
- [x] Chốt 6 quyết định UI → [09](09-ui-ux-handoff.md) §7
- [x] Port toàn bộ màn dashboard từ prototype (gồm Follow-up Prompt A, B, C) → [09](09-ui-ux-handoff.md) §1
- [x] Sửa fixture `src/data/stocks.json` theo chênh lệch có chủ đích ở [10](10-analytics-methodology.md) §12 (mục 1 và 4; mục 2, 3 chấp nhận)

## Quy ước khi sửa tài liệu

- Tài liệu viết tiếng Việt; tên mã, route, biến giữ nguyên.
- Mỗi tài liệu có dòng phiên bản/ngày ở đầu. Ghi rõ đoạn nào là **hiện trạng** và đoạn nào là **thiết kế đích**.
- Khi code đổi một seam (route, `MarketSource`, workspace schema, hạn mức gói), cập nhật [11](11-web-as-built.md) trong cùng thay đổi.
- Quyết định kiến trúc mới → ADR trong `adr/`, rồi cập nhật bảng ở [12](12-architecture-exploration.md) §2.
