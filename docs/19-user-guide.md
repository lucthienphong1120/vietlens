# 19 · Hướng dẫn sử dụng cơ bản

Hướng dẫn này dành cho người dùng cuối của VietLens: đăng nhập, đọc các màn hình và dùng các tính năng chính. Cách tự dựng hệ thống ở [docs/18-vps-linux-setup.md](18-vps-linux-setup.md).

> VietLens là công cụ phân tích, không phải khuyến nghị đầu tư. Mọi điểm số và kế hoạch chỉ là tham khảo; bạn tự quyết định và tự đặt lệnh.

## 1. Đăng nhập và tài khoản

- Mở `/sign-up` để tạo tài khoản bằng email và mật khẩu.
- Email phải được xác minh qua liên kết trong hộp thư thì mới đăng nhập được.
- Quên mật khẩu: dùng `/forgot-password`, liên kết đặt lại gửi qua email.
- Google: nếu hệ thống đã cấu hình `GOOGLE_CLIENT_ID`/`SECRET`, nút Google hiện ở trang đăng nhập.
- Tài khoản demo do người vận hành tạo sẵn (thường là `demo@vietlens.local`), chỉ có khi họ bật; mật khẩu do người vận hành đặt hoặc được sinh ngẫu nhiên.
- Chưa đăng nhập vẫn xem được dashboard ở chế độ khách, nhưng watchlist, danh mục, nhật ký và cảnh báo cần tài khoản để lưu.

## 2. Hiểu trạng thái dữ liệu trước khi đọc số

Góc phải topbar hiển thị độ tươi dữ liệu:

| Trạng thái | Nghĩa |
|---|---|
| `Realtime` | Giá đang cập nhật trong phiên qua DNSE |
| `Trễ 15 phút` | Dữ liệu trong phiên nhưng chậm 15 phút |
| `Dữ liệu đóng cửa` | Giá đóng cửa của phiên gần nhất (dữ liệu ngày) |
| `Nguồn đang bảo trì` | Có cấu hình realtime nhưng feed đang lỗi; số liệu vẫn là giá gần nhất |

Dải đỏ "Nguồn giá đang bảo trì" chỉ xuất hiện khi hệ thống **có** cấu hình realtime mà feed lỗi. Nếu chạy chỉ-EOD (không DNSE, `HM_REALTIME=0`), trạng thái luôn là "Dữ liệu đóng cửa" và không có dải đỏ. Phân tích, biểu đồ và kế hoạch vẫn dùng dữ liệu ngày bình thường.

## 3. Tổng quan (`/dashboard`)

- Chế độ thị trường: trạng thái hiện tại (tăng/điều chỉnh/giảm), số phiên đã giữ trạng thái, tỷ trọng gợi ý.
- Chỉ số: VNINDEX và các chỉ số chính, kèm đường 126 phiên và FTD.
- Độ rộng thị trường: số mã tăng/giảm, phân bố theo ngành.
- Cơ hội: các mã đang ở trạng thái mua sớm hoặc chờ điểm mua.
- Top tăng/giảm: lọc theo thanh khoản và biến động.

## 4. Sóng ngành (`/dashboard/sectors`)

- Mỗi ngành là một điểm trên biểu đồ RRG: trục ngang là sức mạnh tương đối, trục dọc là đà.
- Bốn pha: **Khởi sóng**, **Sóng mạnh**, **Cuối sóng**, **Ngoài sóng**.
- Bảng ngành cho biết pha, điểm sức mạnh, thay đổi, dòng tiền ngoại/tự doanh và mã dẫn dắt.
- Cách đọc nhanh: tìm ngành "Khởi sóng" hoặc "Sóng mạnh" có dòng tiền vào, rồi mở các mã đầu ngành.

## 5. Bàn phân tích (`/dashboard/analysis`)

Đây là màn hình chính để so sánh mã:

- Sáu nhà phân tích chấm 0–100: kỹ thuật, cơ bản, dòng tiền, vĩ mô, tin tức, rủi ro.
- **Điểm hội tụ** tổng hợp sáu điểm; **Early score** đo mức "sớm" của cơ hội.
- **Kết luận**: Mua sớm · Chờ điểm mua · Chờ nhịp chỉnh · Quan sát · Đứng ngoài.
- **Giai đoạn giá**: Khởi sóng sớm, Sát điểm mua, Vừa breakout, Đã chạy xa, Đi ngang, Suy yếu, Xu hướng giảm.
- Bấm tiêu đề cột để sắp xếp, dùng bộ lọc để thu hẹp theo ngành, kết luận, giai đoạn, điểm tối thiểu.
- Bấm mã để mở trang cổ phiếu.

## 6. Radar mua sớm (`/dashboard/radar`)

Dành cho việc tìm mã còn gần điểm mua:

- Khoảng cách tới pivot: càng nhỏ càng gần điểm mua.
- Khối lượng tương đối: dấu hiệu dòng tiền vào.
- RS (sức mạnh tương đối) và pha ngành.
- Điểm Early và kết luận.
- Mặc định giữ các mã có điểm Early từ 65; có thể đổi bộ lọc.

## 7. Trang cổ phiếu (`/dashboard/stocks/<mã>`)

- Đầu trang: giá, % thay đổi, kết luận, giai đoạn, ngành, điểm hội tụ.
- Kế hoạch giao dịch (nếu có): vùng mua, dừng lỗ, mục tiêu 1/2, tỷ lệ R:R, tỷ trọng gợi ý.
- Sáu khối phân tích: luận điểm chính, điểm mạnh, rủi ro và các chỉ báo.
- Biểu đồ nến ngày kèm MA, Bollinger, RSI, MACD, khối lượng.
- Các tab hồ sơ doanh nghiệp, dòng tiền, tin tức và mã cùng ngành.

## 8. Bộ lọc, bảng giá, biểu đồ và các màn hình phân tích

- **Bộ lọc** (`/dashboard/screener`):
  - Hiệu suất: xếp hạng hiệu quả của các bộ lọc đã chạy.
  - Tích lũy: mã đang được gom hàng.
  - Hồi & Điều chỉnh: mã đang nhịp chỉnh trong xu hướng.
  - Bộ lọc của bạn: tự đặt tiêu chí và lưu lại.
- **Bảng giá** (`/dashboard/price-board`): bảng giá theo rổ, cập nhật trong phiên khi có realtime.
- **Biểu đồ** (`/dashboard/chart`): xem nến, chỉ báo và so sánh nhiều mã.
- **Factor Lab**: kiểm định các nhân tố và mô hình điểm.
- **Hiệu suất tín hiệu**: theo dõi kết quả của các tín hiệu đã phát.

## 9. Watchlist, Danh mục và Nhật ký

- **Watchlist**: thêm mã cần theo dõi kèm vùng giá mục tiêu và ghi chú.
- **Danh mục**: nhập giao dịch mua/bán; hệ thống tính NAV theo giá đóng cửa và so với VNINDEX.
- **Nhật ký luận điểm**: ghi lý do mua/bán, điểm vô hiệu, mục tiêu, kết quả và bài học.
- Dữ liệu này thuộc tài khoản của bạn và không hiển thị cho người dùng khác.

## 10. Cảnh báo (`/dashboard/alerts`)

- Tạo quy tắc theo giá, khối lượng, điểm số, pha ngành hoặc tin tức.
- Chọn kênh nhận: email, in-app, Telegram (gói Pro trở lên: vào Cài đặt → Thông báo → "Kết nối Telegram", bấm Start trong Telegram; gõ /stop để ngắt); các kênh Push/Zalo/Webhook hiện ghi nhận nhưng chưa gửi.
- Có thể đặt giờ yên lặng và chỉ báo một lần.

## 11. Hỏi AI, Agents và So sánh

- **Hỏi AI**: đặt câu hỏi bằng tiếng Việt về mã, ngành hoặc kế hoạch; câu trả lời dựa trên dữ liệu của phiên.
- **Agents**: tạo tác vụ tự động theo mẫu (cơ bản, so sánh, tin tức, luận điểm, dòng tiền…), đặt lịch và nhận kết quả.
- **So sánh mã**: đặt 2–4 mã cạnh nhau để so điểm, định giá, dòng tiền và kế hoạch.

## 12. Cài đặt (`/dashboard/settings`)

- Hồ sơ, đổi mật khẩu, đăng xuất các thiết bị khác.
- Giao diện sáng/tối và ngôn ngữ Việt/Anh.
- Thông báo: giờ yên lặng và kênh theo loại sự kiện.
- Xuất dữ liệu workspace và xoá tài khoản.

## 13. Quản trị (chỉ tài khoản admin)

Tài khoản có email nằm trong `HM_ADMIN_EMAILS` (đã xác minh) thấy thêm `/dashboard/admin`:

- Tìm người dùng theo email, xem trạng thái xác minh/ban.
- Ban, unban hoặc xoá người dùng.
- Không thao tác được trên admin khác.
- Xem trang hạ tầng để kiểm tra dịch vụ.

## 14. Mẹo và giới hạn

- Dữ liệu ngày cập nhật sau giờ đóng cửa; trong phiên chỉ có realtime nếu đã cấu hình DNSE.
- Kết luận "Đứng ngoài" là một kết quả hợp lệ, không phải lỗi; khi thị trường xấu, nhiều mã sẽ ở trạng thái này.
- Các con số trên màn hình là số của phiên gần nhất mà hệ thống có; xem nhãn độ tươi ở topbar trước khi ra quyết định.
- Dùng phím `⌘K` / `Ctrl K` để tìm nhanh mã hoặc trang.
- Trên điện thoại, thanh tab dưới cùng thay cho sidebar.
