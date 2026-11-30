# 17 · Repo tương tự và bài học cải tiến

> Rà soát ngày **30/11/2026** dựa trên README và tài liệu công khai. Đây là các dự án gần từng phần của VietLens, không phải đối thủ tương đương hoàn toàn. Không chạy benchmark, không audit toàn bộ mã nguồn và không sao chép mã.

## Bốn repo đối chiếu

| Repo | Phần gần VietLens | Bài học có thể áp dụng | Không nên suy diễn |
|---|---|---|---|
| [Realtime Stock Analysis Tool for Vietnam Market](https://github.com/paht2005/Realtime-Stock-Analysis-Tool-for-Vietnam-Market) | Ứng dụng Streamlit tập trung vào dòng vốn, inflow/outflow, heatmap, tỷ lệ bid/ask và thống kê. | Làm cho phân tích dòng tiền có thể đọc nhanh bằng biểu đồ theo thời gian, heatmap và số liệu tóm tắt; thêm panel giải thích mốc thời gian và nguồn. | README mô tả phạm vi một ứng dụng nhỏ; không chứng minh nguồn dữ liệu ổn định, quyền realtime, hay hiệu quả dự báo. |
| [Vnstock](https://github.com/thinh-vu/vnstock) và [tổ chức mã nguồn hiện hành](https://github.com/vnstock-hq) | Thư viện kết nối dữ liệu Việt Nam; README của kho cá nhân nói rõ đây là kho lịch sử và hướng người dùng tới tài liệu V6, mã công bố tại `vnstock-hq`. | Chọn nguồn tường minh; chuẩn hóa tên cột, kiểu, đơn vị và thời gian; giữ source context cùng kết quả; trả lỗi có mã thay vì chuỗi rỗng khó chẩn đoán. Đây là các nguyên tắc tốt cho provider adapter của VietLens. | Không dùng kho cũ để cài hoặc khẳng định năng lực V6. Thư viện không cấp quyền dữ liệu của bên thứ ba; xác minh license, nguồn và điều khoản hiện hành trước khi tích hợp. |
| [VietFin](https://github.com/vietfin/vietfin) | Thư viện Python bọc các API công khai của công ty chứng khoán với nhóm lệnh theo nghiệp vụ (equity, fundamentals, calendar, index, derivatives). | Tổ chức capability theo miền dữ liệu thay vì để logic vendor lan ra toàn hệ thống; tài liệu hóa attribution, giới hạn và độ không chắc chắn của dữ liệu. | README nói dữ liệu tải về có thể không chính xác và dành cho nghiên cứu/cá nhân; không coi API web công khai là SLA hoặc giấy phép phát lại. |
| [VNStock Agent](https://github.com/mrgoonie/vnstock-agent) | CLI và MCP cho lịch sử giá, báo cáo tài chính, hồ sơ doanh nghiệp, tin, sự kiện và bảng giá, có đầu ra JSON. | CLI/JSON có thể là bề mặt vận hành và kiểm tra canary thuận tiện; MCP có thể là adapter tùy chọn cho trợ lý sau khi đã có API quyền hạn rõ ràng. | Không cần chuyển lõi VietLens sang agent/MCP. Trước khi mở transport mạng phải kiểm soát auth, host binding, quota, secrets và quyền dữ liệu. |

## Cải tiến đề xuất cho VietLens

### Ưu tiên đã xử lý trong thay đổi hiện tại

- Pool DNSE giảm giới hạn mỗi kết nối theo `subscriptions_max` nhận tại `auth_success` hoặc cap trong lỗi server; khi cap giảm, chia lại danh sách mã và cập nhật capacity để tiến trình poll REST có thể tiếp nhận phần vượt sức chứa.
- Hộp thoại cảnh báo tại trang mã gọi server function lưu rule; thông báo thành công chỉ xuất hiện sau khi lưu. Các kênh chưa được triển khai được nêu rõ, không còn mô tả rằng chúng chắc chắn sẽ gửi.
- Quota cảnh báo thống nhất theo số rule đang bật. Việc bật lại rule cũng được serialize theo từng user và bị từ chối nếu đã đạt quota.
- README nguồn Vnstock được đối chiếu lại: kho `thinh-vu/vnstock` là kho lịch sử; tham chiếu mã và hướng dẫn V6 qua `vnstock-hq`/trang docs hiện hành.

### Việc cần kiểm tra tiếp trước khi mở rộng

1. **DNSE live-capacity:** kiểm tra bằng tài khoản được phép dùng các trường hợp `subscriptions_max` 100/200, cách server đếm channel×symbol, lỗi vượt cap, resubscribe, mất tick và tốc độ fallback REST. Unit tests không thay thế phép thử live có kiểm soát.
2. **Nguồn gốc dữ liệu xuyên suốt:** giữ `provider`, thời điểm nguồn và thời điểm VietLens nhận dữ liệu đi cùng dữ liệu đã chuẩn hóa; khi fallback hoặc dữ liệu stale, UI phải thể hiện trạng thái thay vì trình bày như nguồn realtime khỏe.
3. **Fixture contract cho adapter:** mỗi provider có payload đã khử bí mật, kiểm tra schema/đơn vị/timezone/adjusted price, lỗi auth/429/blocked và cảnh báo schema drift. Không cho phép lỗi parse biến thành bảng rỗng hợp lệ.
4. **Khả năng tái lập phân tích:** tiếp tục lưu version công thức, snapshot dữ liệu đầu vào và ngày `as-of`; so sánh với baseline đơn giản và công bố hạn chế survivorship/look-ahead trước khi dùng như bằng chứng hiệu quả.
5. **CLI/API cho tự host:** cân nhắc lệnh xuất JSON và health/provider diagnostics trước. Chỉ triển khai MCP hoặc HTTP agent transport nếu có nhu cầu thật và đã xác định auth, quota, key storage và quyền phân phối.
6. **Pháp lý và kênh cảnh báo:** hoàn tất rà soát quyền dùng dữ liệu, nội dung điều khoản/bảo mật/miễn trừ và tích hợp giao nhận từng kênh trước khi công bố rằng tính năng đó hoạt động.

## Cổng chất lượng trước khi phát hành

- Kiểm thử `go test ./...`, test web, Python tests, typecheck và lint trong CI; lưu kết quả theo commit.
- Chạy integration test pool DNSE bằng fake server cho auth cap, lỗi cap, reconnect, thay plan và cancel; không kiểm thử với dịch vụ production ngoài phạm vi được cho phép.
- Theo dõi provider health, tuổi dữ liệu, reconnect, số request REST, 429/403 và số mã thiếu; phân biệt lỗi provider với thị trường không có giao dịch.
- Chỉ bật public distribution sau khi quyền dữ liệu, chính sách và các kênh được hỗ trợ đã xác nhận.

## Nguồn đã xem

- [README Realtime Stock Analysis Tool](https://raw.githubusercontent.com/paht2005/Realtime-Stock-Analysis-Tool-for-Vietnam-Market/master/README.md).
- [README kho Vnstock lịch sử](https://raw.githubusercontent.com/thinh-vu/vnstock/main/README.md), [tổ chức mã nguồn hiện hành](https://github.com/vnstock-hq) và [tài liệu Vnstock V6](https://vnstocks.com/docs/vnstock/v6).
- [README VietFin](https://raw.githubusercontent.com/vietfin/vietfin/main/README.md).
- [README VNStock Agent](https://raw.githubusercontent.com/mrgoonie/vnstock-agent/main/README.md).
