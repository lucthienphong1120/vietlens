# 0004 · Adapter đa nguồn: realtime ở Go, theo lô ở Python, cấu hình và mapping dùng chung

- Trạng thái: **Chấp nhận** (08/11/2026)
- Ngày: 07/11/2026
- Liên quan: Q14 (và Q13) trong `docs/12-architecture-exploration.md`; K3, K4, K7; `docs/03-data-gateway.md` §1.1–1.9; `docs/08-api-providers.md`; ADR 0002, 0003

## Bối cảnh

- Dự kiến 9 nguồn ngoài: DNSE V2, SSI FastConnect V3, VCI, KBS (giá và doanh nghiệp); CafeF, Vietstock, CBTT (tin); SBV, GSO (vĩ mô). vnstock đã bị loại (K7), chỉ dùng mã nguồn 4.x để tra endpoint.
- Mỗi nguồn khác nhau về đơn vị giá, kiểu số, định dạng thời gian, mã sàn, phân ngành, tên chỉ tiêu BCTC (`03` §1.1).
- Gateway Go đã có: port theo năng lực (`QuoteProvider`, `BarsProvider`, `StreamProvider`), phân loại lỗi, `Registry`, `Aggregator` có breaker theo provider × endpoint, có test. Adapter `dnse/ssi/vci/kbs` là stub.
- Python ingest mới có registry job và lịch cron; chưa có lớp adapter. Docs 03 trước đây chỉ có một câu "Python dùng cùng contract".
- Cùng một nguồn (SSI, VCI, KBS) có cả năng lực cần ngay trên đường request (quote) và năng lực chạy theo lô (nến lịch sử, BCTC).
- Chưa nguồn nào được gọi thử với dữ liệu thật (spike `08` §5). Lát cắt đầu tiên (`12` §4) cần nến ngày thật của 5–10 mã, dùng nội bộ.

## Phương án

1. **Chia theo kiểu tải:** Go giữ adapter realtime và quote theo yêu cầu; Python giữ mọi adapter theo lô. Chỉ năng lực Quote có ở cả hai ngôn ngữ.
   - Ưu: mỗi ngôn ngữ làm việc nó mạnh; ít code trùng; Go không phải chứa logic BCTC, tin, vĩ mô.
   - Nhược: mapping và fixture phải dùng chung giữa hai ngôn ngữ.
2. **Mọi adapter ở Go**, Python chỉ phân tích.
   - Ưu: một chỗ duy nhất cho adapter.
   - Nhược: crawl HTML tin, parse BCTC, vĩ mô viết bằng Go tốn công hơn; ingest phải gọi Go qua API hoặc ghi qua Go; trái `02` §4.
3. **Mọi adapter ở Python**, Go đọc Redis/DB.
   - Nhược: realtime WebSocket (DNSE ký HMAC, xoay kết nối 8 giờ, coalesce) và fallback quote trên đường request trở nên chậm hoặc phải đi vòng.

## Quyết định

Chọn **phương án 1**, kèm các quy tắc sau. Chi tiết kỹ thuật ở `03` §1.5–1.9; ADR này chốt nguyên tắc.

**1. Mô hình adapter giống nhau ở hai ngôn ngữ:** client (I/O, auth, rate limit, ghi payload gốc vào MinIO) → DTO (chỉ trong package nguồn) → translator (đổi về canonical) → validator (bất biến). Adapter cài port theo **năng lực**; job, BFF, alerter chỉ gọi port.

**2. Phân công năng lực** (ma trận đầy đủ và thứ tự mặc định ở `03` §1.5):

| Ở Go | Ở Python |
|---|---|
| `StreamProvider` (DNSE → SSI), `QuoteProvider` (DNSE snapshot → SSI → VCI → KBS → DB), `IntradayBarsProvider` (gộp từ tick, SSI bù) | `BarsProvider` 1D, `SecurityListProvider`, `CorporateActionsProvider`, `FinancialsProvider`, `CompanyProvider`, `FlowsProvider`, `NewsProvider` (gộp), `MacroProvider` |

**3. Ba kiểu kết hợp nguồn**, khai báo theo năng lực: `fallback`, `primary_reconcile` (ghi từ nguồn 1, đêm đối soát, lệch > 0,5% ghi `data_quality_issues`), `union` (gộp + khử trùng, cho tin).

**4. Cấu hình và dữ liệu tham chiếu dùng chung, nằm trong `packages/contracts`:**
- `providers.yaml`: nguồn bật/tắt, IP egress, rate limit, secret cần, thứ tự và kiểu kết hợp theo năng lực. Admin ghi đè tạm qua NATS KV.
- `mappings/`: sàn, ngành → ICB nội bộ, chỉ tiêu BCTC → `item_code` (tách ngân hàng / CTCK / bảo hiểm / doanh nghiệp).
- `fixtures/{provider}/{dataset}/`: payload thật + `*.expected.json`; test Go và Python cùng đọc.
- Canonical còn thiếu thêm trước adapter tương ứng: `corporate-action`, `financial-item`, `company`, `holder`, `flow-day`, `macro-point` (sinh code theo ADR 0003).

**5. Phân loại lỗi dùng chung tên** ở hai ngôn ngữ: `Retryable`, `RateLimited(retry_after)`, `Schema`, `Auth`, `Blocked`, `QuotaExceeded`, `NotFound`, `NotImplemented`. Breaker và retry chỉ đọc loại lỗi.

**6. Ràng buộc:**
- Không dùng vnstock, không chép mapping của vnstock (giấy phép bảo lưu quyền với mapping).
- DTO không ra khỏi package nguồn: Go dùng depguard (khi có linter), Python dùng ruff `flake8-tidy-imports`.
- Mọi adapter chạy trên máy có IP egress cố định; không chạy trên serverless.
- Mỗi lần chạy job ghi `ingestion_runs` kèm nguồn đã dùng.

**7. Adapter đầu tiên (cho lát cắt `12` §4):** **KBS `BarsProvider` 1D ở Python**. Lý do: endpoint `GET /stocks/{sym}/data_day?sdate=&edate=` không cần auth (`08` §3.3), nên không phải chờ key SSI hay văn bản DNSE. Chỉ dùng nội bộ, nạp 5–10 mã. Khi có key SSI thì thêm `ssi` làm nguồn 1 cho nến ngày và chuyển KBS sang vai đối soát, đúng ma trận.

**8. Thêm nguồn mới** theo checklist `03` §1.9: spike → fixture → adapter + test offline → mapping → khai báo cuối danh sách → canary 10 phút + đối soát 1–2 tuần rồi mới nâng thứ tự.

## Hệ quả

- Thêm hoặc thay nguồn (kể cả data vendor trả phí sau này) chỉ đụng tới một package adapter, `providers.yaml` và mapping; lõi không đổi.
- Năng lực Quote tồn tại ở cả Go và Python; translator hai bên phải qua cùng fixture để không lệch.
- `packages/contracts` lớn thêm (`providers.yaml`, `mappings/`, `fixtures/`); `contracts:check` phải kiểm mapping trỏ tới mã nội bộ có thật và `*.expected.json` hợp lệ theo schema.
- Việc phải làm: tạo `horsemoon_ingest/providers/` (`base.py`, `registry.py`, `chain.py`, `kbs/`), thêm `IntradayBarsProvider` vào Go, mở rộng phân loại lỗi Python, thêm 6 canonical schema, tạo `providers.yaml` và thư mục mapping/fixture.
- Thứ tự nguồn trong ma trận là giả định; kết quả spike `08` §5 có thể đổi thứ tự hoặc loại nguồn, khi đó sửa `providers.yaml` và cập nhật `03` §1.5, không cần ADR mới.
- Mọi dữ liệu từ 9 nguồn này chỉ dùng nội bộ cho tới khi có văn bản chấp thuận của DNSE/SSI hoặc hợp đồng data vendor (`01` §8).

## Ghi chú khi chấp nhận (08/11/2026)

- Đã làm: `providers/vci/{client,dto,translate}.py` (nến ngày và danh sách mã), ghi Postgres bằng `db.py`, job `symbols` và `eod_bars --symbols`, `task ingest:slice` nạp 8 mã; giá thô nhân 1000 thành đồng.
- Khác so với ADR: nguồn đầu tiên là **VCI**, không phải KBS. Giá VCI đã điều chỉnh, lưu với `adj_factor=1`. Phản hồi thô lưu thành fixture trong repo, chưa có MinIO.
- Hoãn: `providers.yaml`, `mappings/`, `base.py`/`chain.py`, adapter KBS, `IntradayBarsProvider` ở Go, 6 canonical schema mới.
