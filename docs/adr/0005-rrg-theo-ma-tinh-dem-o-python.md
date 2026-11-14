# 0005 · RRG theo mã trên màn Hiệu suất: tính đêm ở Python, Gateway chỉ đọc

- Trạng thái: **Chấp nhận** (14/11/2026)
- Ngày: 14/11/2026
- Liên quan: `docs/10-analytics-methodology.md` §10; `docs/14-screeners-performance-accumulation-bounce.md` §4.2, §5; ADR 0002

## Bối cảnh

Màn Hiệu suất cần biểu đồ RRG cho các mã đang trên bảng xếp hạng. Toán RRG (RS-Ratio, RS-Mom, pha có vùng trễ) đã có ở `sectors_rrg` cho ngành. Dữ liệu là tuần, đổi một lần mỗi đêm; bảng xếp hạng thì làm tươi mỗi 5 giây.

## Quyết định

- `py/analytics` tính RRG tuần của từng mã so với VN-Index bằng chính `sectors_rrg.rs_ratio_and_momentum` và `classify_series`, ghi 12 tuần gần nhất vào `mkt.stock_waves` (migration 0019) trong lần chạy hằng ngày, ngay sau `sector_waves`. Không thêm job hay CLI mới.
- Gateway chỉ đọc: `GET /internal/v1/screeners/performance/rrg` lấy các mã trên bảng (cùng bộ lọc, Free chỉ VN30), ghép với sóng đã cache 5 phút, trả `{items, asOf}`. Store Memory trả 501.
- Chỉ vẽ các mã đang trên bảng (tối đa 20), không vẽ cả vũ trụ.
- Mã có < 116 tuần giá không có dòng (RS-Mom là z-score của ROC của z-score; kế hoạch ban đầu ghi 62 tuần là sai).

## Phương án đã loại

- **Tính trong Go theo request từ `ohlcv_daily`:** trái nguyên tắc "Python tính, Gateway đọc", tốn CPU mỗi request cho dữ liệu đổi theo đêm.
- **Thêm `tail` vào `PerfRow`:** làm nặng payload poll 5 giây bằng dữ liệu chỉ đổi mỗi đêm.
- **Tham số `symbols=`:** gói Free có thể dùng để dò mã ngoài VN30; dùng lại pool của bảng giữ nguyên quy tắc gói.
- **Vẽ RRG ngành thay cho mã:** đã có ở trang Ngành.

## Hệ quả

- Cần migration 0019 và một lần chạy analytics trước khi Gateway mới có dữ liệu; trước đó panel hiện ghi chú rỗng. Rollback: deploy lại bản cũ của Gateway/web, bảng có thể để nguyên; `goose down` chỉ sau khi đã gỡ bước ghi ở analytics.
- Dữ liệu theo tuần: panel ghi ngày `asOf`; mã dừng giao dịch (điểm mới nhất cũ hơn ngày mới nhất) bị loại.
- Chạy `--symbols` cho ngày mới hơn lần chạy đầy đủ cuối có thể tạm ẩn các mã khác đến lần chạy đầy đủ kế tiếp; lần chạy đêm không bị ảnh hưởng.
