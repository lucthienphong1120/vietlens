# 16 · Chọn nguồn dữ liệu cho VietLens

> Cập nhật 30/11/2026. Đây là rà soát tài liệu công khai, không phải kiểm thử bằng credential thật, đo uptime hay tư vấn pháp lý. Biểu phí và quyền phân phối phải được nhà cung cấp xác nhận cho tài khoản cụ thể.

## Kết luận nhanh

- **Tự host để xem phân tích ngày:** VietLens hiện có thể nạp dữ liệu qua adapter VCI mà không cần API key cá nhân. Đây là endpoint không chính thức; không có SLA và không thể kết luận miễn phí lâu dài.
- **Giá trong phiên:** adapter DNSE là lựa chọn hiện được triển khai. Dùng API Key/Secret để đọc dữ liệu; không cần Trading Token. Mỗi WebSocket sống tối đa 8 giờ, sau đó pool VietLens tự kết nối lại và đăng ký lại stream. Mức phí lâu dài không được xác nhận bằng biểu phí chính thức trong tài liệu đã rà soát.
- **TCBS:** API thị trường có tài liệu và đăng ký API key miễn phí; JWT nhận bằng API Key + iOTP có thời hạn tối đa 8 giờ. VietLens hiện chưa có adapter TCBS, vì vậy nhập key TCBS không làm app tự chuyển nguồn.
- **Dùng cho dịch vụ công khai:** khóa cá nhân và API miễn phí không đồng nghĩa có quyền phát lại dữ liệu. Trước khi mở cho người khác, cần xác nhận quyền sử dụng/phân phối bằng văn bản hoặc dùng hợp đồng datafeed.

## So sánh

| Nguồn | Chi phí và xác thực | Mức phù hợp với phân tích | Tính lâu dài và giới hạn |
|---|---|---|---|
| **VCI qua adapter hiện tại** | Không cần key cá nhân trong lệnh ingest của VietLens. Không phải API sản phẩm có biểu phí/SLA đã công bố trong tài liệu này. | Nguồn EOD hiện có trong code; hỗ trợ dữ liệu cần cho bước khởi tạo và phân tích ngày. | Endpoint không chính thức có thể đổi, chặn IP hoặc ngừng hoạt động. Không coi là “free forever”; điều khoản và quyền sử dụng cần xác minh. |
| **DNSE LightSpeed** | Cần tài khoản DNSE và API Key/Secret. REST ký HMAC; xác thực market data không cần Trading Token. Tài liệu khảo sát cũ ghi dữ liệu miễn phí cho khách DNSE, nhưng biểu phí dài hạn chưa được xác nhận ở đây. | Phù hợp realtime, OHLC/giá, chỉ số và một số dữ liệu thị trường; không thay thế nguồn báo cáo tài chính đầy đủ. Đã có adapter realtime trong VietLens. | WebSocket bị đóng tối đa sau 8 giờ; `ingest-rt` tự reconnect, xác thực lại và subscribe lại. Rate/quota phụ thuộc endpoint và key. Quyền chia sẻ cho bên thứ ba bị hạn chế theo điều khoản DNSE nếu chưa được chấp thuận. |
| **TCBS iFlash** | TCBS ghi đăng ký API key miễn phí. Lấy JWT bằng API Key + iOTP; token có thời hạn tối đa 8 giờ. Gia hạn API key là thao tác riêng với access token. | Tài liệu có lịch sử giá, nến OHLCV, bảng giá và cung cầu; đủ cơ sở để xem xét adapter giá/EOD. | Luồng lấy token cần OTP; tài liệu đã rà soát không xác lập refresh không cần OTP. Chưa có adapter TCBS trong code VietLens, nên chưa thể dùng làm fallback ngay. |
| **FHSC Open API** | Tài liệu công bố các hạng Free, Pro, Enterprise; quota/giá cụ thể của Free cần kiểm tra tại tài khoản hoặc hỏi nhà cung cấp. | Phạm vi API rộng trong tài liệu: giá lịch sử, báo cáo tài chính, sự kiện và một số dữ liệu thị trường; đáng làm spike cho tầng fundamentals. | Có thể phù hợp để thử, nhưng chưa tích hợp và chưa kiểm tra chất lượng/độ đầy đủ/giới hạn endpoint bằng tài khoản thật. |
| **SSI FastConnect** | Cần tài khoản/đăng ký và key. Tài liệu công khai đã xem chưa đủ để chốt phí hiện hành. | Có OHLC, lịch sử dài, sự kiện quyền và streaming; phù hợp làm nguồn đối chiếu nếu đã có quyền truy cập. | Điều khoản hạn chế dữ liệu cho mục đích của chính khách hàng và cấm cung cấp cho bên thứ ba nếu không được phép; chưa có adapter trong bản VietLens này. |
| **Vnstock** | Là thư viện Python kết nối tới các nguồn khác, không phải data API host độc lập. Bản Cộng đồng có quyền dùng phần mềm giới hạn theo license riêng. | Có thể giúp thử nghiệm lấy dữ liệu từ các nguồn mà thư viện hỗ trợ, nhưng không thay thế quyền truy cập/điều khoản của nguồn gốc. | Không dùng Vnstock như cam kết về uptime hoặc quyền phân phối dữ liệu; phiên bản và license cần kiểm tra lại trước khi thêm dependency. Không phải adapter runtime của VietLens hiện tại. |
| **FiinGroup Datafeed** | Nhà cung cấp công bố dịch vụ API/datafeed; giá cần yêu cầu báo giá. | Hướng phù hợp hơn khi cần dữ liệu rộng, hợp đồng và quyền tích hợp vào sản phẩm. | Cần làm rõ quyền dùng, phạm vi hiển thị, số người dùng, độ trễ, thời hạn lưu và phí trong hợp đồng. |

## Quyết định đề xuất

### Chạy cá nhân, không có DNSE

1. Dùng `task ingest:slice` để kiểm tra EOD và analytics với dữ liệu VCI hiện được cấu hình.
2. Không gọi nó là nguồn chính thức, ổn định lâu dài hoặc được cấp phép phân phối. Theo dõi lỗi ingest và giữ snapshot/backup dữ liệu để có thể chạy lại.
3. TCBS chưa sử dụng được trực tiếp cho đến khi có adapter riêng; không cần lấy TCBS token để chạy bản hiện tại.

### Chạy cá nhân, cần realtime

1. Bật adapter DNSE với API Key/Secret của tài khoản được phép dùng.
2. Giữ `ingest-rt` chạy; khi DNSE đóng WebSocket sau 8 giờ, code pool tự kết nối lại. Đây không phải chu kỳ yêu cầu người dùng khởi động lại app hay lấy Trading Token.
3. Kiểm tra trực tiếp phí/quota hiện hành với DNSE; đừng suy ra “miễn phí lâu dài” từ việc tài khoản hiện tại gọi được API.

### Chạy cho người dùng khác

Không tái phân phối dữ liệu lấy bằng key cá nhân. Hỏi nhà cung cấp về quyền lưu, xử lý, hiển thị dữ liệu đã xử lý, số người dùng, độ trễ và điều kiện attribution; nếu cần, lấy báo giá datafeed thương mại. SSI công khai điều khoản hạn chế chia sẻ bên thứ ba; điều khoản của DNSE cũng yêu cầu có chấp thuận bằng văn bản cho phạm vi phân phối.

## Ảnh hưởng tới logic phân tích

- Dữ liệu flow 5/20 phiên nay chỉ được cộng khi có đủ ngày và mọi giá trị trong cửa sổ. Nếu thiếu ngày/giá trị, phần tương ứng thành `missing` thay vì cộng các phiên còn lại rồi ngầm coi phần thiếu là 0.
- RRG tính trọng số vốn hóa/GTGD mỗi phiên và chỉ lưu điểm cuối tuần. Trần 15% không khả thi nếu số mã hợp lệ dưới 7; trong trường hợp đó code chia đều, nên trọng số thực tế vượt 15%. Cần quyết định riêng nếu muốn thay quy tắc này.
- Sự kiện doanh nghiệp vẫn phụ thuộc độ bao phủ của nguồn ingest; khi nguồn không cung cấp trạng thái đầy đủ theo loại sự kiện, “không có bản ghi” có thể đồng nghĩa “chưa biết”, không chắc là “không có sự kiện”.

## Nguồn chính thức đã rà soát

- [TCBS — quy trình đăng ký/xác thực và thời hạn token](https://developers.tcbs.com.vn/docs/v1.0.0/workflow/)
- [TCBS — trao đổi API Key + iOTP lấy JWT](https://developers.tcbs.com.vn/docs/v1.0.0/auth/token/)
- [TCBS — nến OHLCV dài hạn](https://developers.tcbs.com.vn/docs/v1.0.0/stock/bars-long-term/)
- [DNSE — nền tảng API](https://developers.dnse.com.vn/docs/guide/intro/api_platform/)
- [DNSE — xác thực API](https://developers.dnse.com.vn/docs/guide/intro/authentication/)
- [DNSE — rate limit](https://developers.dnse.com.vn/docs/guide/ratelimits/)
- [DNSE — WebSocket market data](https://developers.dnse.com.vn/docs/guide/market-data/connect/)
- [DNSE — điều khoản LightSpeed API](https://hdsd.dnse.com.vn/die-u-khoa-n-di-ch-vu-dnse/dieu-khoan-san-pham-dich-vu/dieu-khoan-san-pham-lightspeed-api)
- [FHSC — giới thiệu và phân hạng API](https://developers.fhsc.com.vn/introduction)
- [FHSC — rate limits](https://developers.fhsc.com.vn/rate-limits.md)
- [SSI — cổng nhà phát triển](https://developers.ssi.com.vn/)
- [SSI — điều khoản FastConnect](https://developers.ssi.com.vn/term-condition)
- [Vnstock — nguồn dữ liệu](https://vnstocks.com/docs/vnstock/v6/tham-khao/nguon-du-lieu)
- [Vnstock — license](https://vnstocks.com/policies/license)
- [FiinGroup — API Datafeed](https://fiingroup.vn/vi/giai-phap-du-lieu-chung-khoan-api-datafeed-microsite.html)
- [Horsemoon upstream — khảo sát nguồn ban đầu](https://github.com/RinNguyens/rinng-horsemoon/blob/main/docs/08-api-providers.md)
