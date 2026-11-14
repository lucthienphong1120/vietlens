# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Thiết kế phục vụ ngang nhau hai nhóm (đã xác nhận 11/11/2026); mỗi màn tự cân bằng giữa giải thích và mật độ thông tin.

- **F0 có phương pháp (P1):** mới đầu tư 0–2 năm, vốn 50–500 triệu, xem chứng khoán sau giờ làm. Việc cần làm: biết thị trường đang thuận hay nghịch, ngành nào đáng chú ý, và hiểu vì sao.
- **Swing trader (P2):** giao dịch 2–20 phiên, theo dõi 30–100 mã, đã quen TradingView/AmiBroker. Việc cần làm: quét toàn thị trường mỗi ngày, biết ngay khi mã chạm điểm mua, kèm kế hoạch R:R.

Nhóm phụ (có trong spec, không phải ưu tiên thiết kế):

- **Nhà đầu tư bán chuyên (P3):** vốn 1–20 tỷ, cần BCTC, định giá, dòng tiền và tin tức ở một nơi.
- **Môi giới / CLB đầu tư / quỹ nhỏ (P4):** đội 3–30 người, cần workspace chung và xuất báo cáo.
- **Admin/Analyst nội bộ (P0):** theo dõi sức khỏe nguồn dữ liệu, chỉnh tham số mô hình.

## Product Purpose

Horsemoon là terminal phân tích chứng khoán Việt Nam theo phương pháp. Nó chỉ ra ngành nào đang vào sóng, mã nào trong ngành đó đang hình thành điểm mua, và giúp nhà đầu tư hành động có kỷ luật (vùng mua, dừng lỗ, tỷ trọng). Mọi kết luận đi kèm lý do để người dùng tự kiểm chứng.

## Positioning

Một câu định vị: "Sóng ngành → Mã dẫn dắt → Điểm mua → Kỷ luật."

Khác biệt nằm ở phương pháp xuyên suốt từ thị trường xuống từng lệnh: chế độ thị trường quyết định tỷ trọng, sóng ngành (RRG 4 pha) chọn nơi tìm mã, sáu "chuyên viên" chấm từng mã thành một kết luận 5 mức, và kế hoạch giao dịch có vùng mua, dừng lỗ, chốt lời.

## Operating Context

Người dùng mở sản phẩm trong cả ba hoàn cảnh (đã xác nhận 11/11/2026):

- **Buổi tối sau giờ làm:** xem lại thị trường và lên kế hoạch cho phiên sau, trên laptop.
- **Trong phiên giao dịch:** mở song song với bảng giá hoặc app công ty chứng khoán, trên màn hình bàn làm việc.
- **Trên điện thoại:** liếc nhanh cảnh báo và trạng thái thị trường khi đang di chuyển.

Sản phẩm chạy theo nhịp phiên giao dịch Việt Nam (HOSE, HNX, UPCOM) và có trạng thái phiên (ví dụ nghỉ trưa) cùng độ tươi dữ liệu (ví dụ "Trễ 15 phút") hiển thị trên giao diện.

## Capabilities and Constraints

- **Không làm:** không nhận lệnh, không giữ tiền, không khớp lệnh thật. Không cam kết lợi nhuận và không "phím hàng" cá nhân hóa.
- **Gói dịch vụ:** Free, Pro, Max, Team. Nội dung ngoài gói hiển thị ở trạng thái khóa kèm lời mời nâng cấp; gói Free xem dữ liệu trễ 15 phút.
- **Ngôn ngữ:** tiếng Việt là ngôn ngữ nguồn, có bản tiếng Anh. Chuỗi được khóa theo câu tiếng Việt, câu chưa dịch sẽ hiện tiếng Việt.
- **Giao diện sáng và tối:** cả hai đều được hỗ trợ; theme sáng dùng nền trắng.
- **Khối lỗi cục bộ:** một khối không tải được dữ liệu thì chỉ khối đó báo lỗi, trang không vỡ.
- **Thuật ngữ cố định:** chế độ thị trường (Uptrend xác nhận / Uptrend chịu áp lực / Điều chỉnh / Downtrend); pha ngành (Khởi sóng / Sóng mạnh / Cuối sóng / Ngoài sóng); kết luận (Mua sớm / Chờ điểm mua / Chờ nhịp chỉnh / Quan sát / Đứng ngoài). Tên mục điều hướng lấy theo sidebar (Tổng quan, Sóng ngành, Bàn phân tích, Radar mua sớm…).
- **Tài liệu chi tiết:** `docs/01-product-spec.md` (tính năng, phân gói), `docs/09-ui-ux-handoff.md` (giao diện), `docs/10-analytics-methodology.md` (định nghĩa điểm số và kết luận).

## Brand Commitments

- **Tên:** viết "Horsemoon", một từ (đã xác nhận 11/11/2026). Logo dùng chữ thường liền "horsemoon". Giao diện, email và tài liệu đã đổi từ "Horse Moon" sang "Horsemoon" ngày 11/11/2026.
- **Giọng:** tiếng Việt trực tiếp, nói thẳng việc cần làm, luôn kèm lý do.

## Evidence on Hand

- Dữ liệu thị trường thật qua Gateway (chỉ số, ngành, mã) và snapshot dự phòng trong repo.
- Chưa có lời chứng thực của khách hàng, số liệu người dùng, hay bài báo. Không được bịa các thứ này.
- Giá gói trong spec là đề xuất ở trạng thái draft; không coi là giá đã chốt.

## Product Principles

1. **Kết luận luôn đi kèm lý do.** Người dùng phải tự kiểm chứng được vì sao một mã được chấm như vậy.
2. **Kỷ luật trước cơ hội.** Vùng mua, dừng lỗ và tỷ trọng quan trọng ngang với việc tìm ra mã.
3. **Đi từ trên xuống.** Thị trường → ngành → mã → lệnh; màn nào cũng cho biết mình đang ở tầng nào.
4. **Trung thực về dữ liệu.** Luôn hiện độ tươi, trạng thái phiên và chỗ nào đang thiếu dữ liệu.
5. **Không phải khuyến nghị đầu tư.** Sản phẩm hỗ trợ ra quyết định, không ra quyết định thay người dùng.

## Accessibility & Inclusion

WCAG 2.1 AA ở cả hai theme. Không truyền nghĩa chỉ bằng màu (tăng/giảm có dấu `+`/`−`). Biểu đồ có bản tóm tắt dạng text. Focus luôn nhìn thấy được. Tôn trọng thiết lập giảm chuyển động.
