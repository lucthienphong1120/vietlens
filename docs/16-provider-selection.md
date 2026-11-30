# 16 · Chọn nguồn dữ liệu cho VietLens

> Rà soát tài liệu công khai ngày **30/11/2026**. Đã kiểm tra tài liệu API, một số đặc tả và mã VietLens; **không** có credential, không gọi endpoint dữ liệu trực tiếp trong lần rà soát này, không đo uptime và không đưa ra kết luận pháp lý. Giá, hạn mức theo tài khoản và quyền phân phối phải được nhà cung cấp xác nhận bằng văn bản.

## Kết luận điều hành

- **Đang chạy trong mã:** ingest ngày dùng adapter VCI tự viết, không cần API key riêng; đây là endpoint web không chính thức, không có SLA hoặc cam kết truy cập/phân phối. `ingest-rt` là tiến trình DNSE riêng cho giá trong phiên. Chưa có adapter runtime cho TCBS, SSI, FHSC hay FiinGroup; adapter DNSE tổng quát trong Gateway vẫn là khung chưa triển khai.
- **Cá nhân / thử nghiệm:** VCI có thể tiếp tục phục vụ kiểm tra pipeline; DNSE là đường realtime đang có code riêng nhưng cần key và xác nhận hạn mức vận hành. TCBS và FHSC đáng làm spike kế tiếp: TCBS có OHLCV và WebSocket nhưng JWT tối đa 8 giờ lấy bằng iOTP; FHSC có REST market data, lịch sử OHLCV, dữ liệu tự doanh và bộ chỉ số tài chính, với quota/giá cụ thể chưa công khai.
- **Dịch vụ nhiều người dùng:** chưa có căn cứ cho phép đưa dữ liệu từ key cá nhân, VCI/KBS hoặc phần mềm Vnstock ra cho người dùng VietLens. Điều khoản DNSE nêu rõ dữ liệu chỉ phục vụ giao dịch của khách hàng và cấm chia sẻ cả dữ liệu đã xử lý nếu chưa được chấp thuận bằng văn bản. Điều khoản SSI được rà soát nói rõ về FastConnect API Trading; cần xác nhận phạm vi áp dụng cho key chỉ đọc dữ liệu. Với FHSC/TCBS/FiinGroup, hợp đồng phải ghi rõ quyền hiển thị, lưu trữ, xử lý và phân phối dữ liệu cho bên cuối.
- **Không có nguồn nào được xác nhận “miễn phí vô thời hạn”.** “Đăng ký key miễn phí”, một hạng Free, hạn mức API, quyền sử dụng phần mềm và quyền phát lại dữ liệu là các vấn đề khác nhau.

## So sánh nhà cung cấp

| Nguồn | Truy cập và chi phí theo tài liệu | Độ phủ có ích cho VietLens | Tình trạng trong mã và rủi ro |
|---|---|---|---|
| **VCI / Vietcap** | Adapter hiện tại gọi REST web endpoints không chính thức; không cần key cá nhân. Không tìm thấy biểu phí, SLA hay giấy phép datafeed công khai cho các endpoints này. | OHLCV ngày/giờ, mã, hồ sơ, tài chính, cổ đông, sự kiện và dữ liệu khối ngoại theo các chức năng VietLens đang lấy. | **Đã tích hợp** trong Python ingest; có giới hạn tốc độ, retry và ngắt gọi host sau lỗi chặn/timeout. Endpoint/schema/IP có thể đổi; chạy được không chứng minh quyền dùng hoặc quyền phát lại. |
| **DNSE LightSpeed** | Đăng ký API Key/Secret qua tài khoản; REST dùng HMAC. Trading Token/OTP chỉ cho lệnh, không phải market-data auth. Tài liệu hạn mức API có quota theo key/endpoint; không thấy bảng phí market-data hiện hành trong các trang đã rà soát. | Realtime WebSocket: trade, top price, OHLC, foreign, chỉ số; REST OHLC lịch sử và dữ liệu giao dịch. Không phải nguồn BCTC đầy đủ. | **Có `ingest-rt` riêng** và ingest lịch giao dịch; pool reconnect sau khi connection đóng. Tài liệu WS công bố 200 streams/connection, nhưng payload `auth_success` mẫu trong mã trả `subscriptions_max:100`; mã mặc định 200 nhưng nay giảm capacity theo giá trị được thương lượng; vẫn cần đo live cap và cách server đếm streams. |
| **TCBS iFlash Open API** | Đăng ký API key trên TCInvest được mô tả là miễn phí. Đổi key + iOTP lấy JWT tối đa 8 giờ; API key có endpoint xem hạn dùng và gia hạn bằng iOTP. Tài liệu công khai chưa cho con số rate limit ở các trang đã rà soát. | REST OHLCV dài hạn (ngày/tuần/tháng), dữ liệu trong phiên và WebSocket bảng giá cơ sở. Cần spike để xác nhận độ sâu lịch sử, lịch sử điều chỉnh và các trường cụ thể. | **Chưa tích hợp.** Token 8 giờ là chi phí vận hành của xác thực, không có nghĩa phải khởi động lại ứng dụng sau mỗi 8 giờ; dịch vụ cần quy trình người dùng cấp iOTP mới khi token hết hạn. Điều khoản phân phối market-data cần hỏi riêng. |
| **FHSC Open API** | Hạng tài khoản Free/Pro/Enterprise được nhắc trong tài liệu rate limit; hạn mức số cụ thể và biểu phí không hiện trong tài liệu công khai đã xem. Endpoint market data dùng `X-FH-APIKEY`; không cần HMAC cho các GET thị trường. | REST quote và OHLCV; cổ phiếu Việt Nam có nhiều resolution. Tài liệu OpenAPI mô tả lịch sử tự doanh theo ngày, cửa sổ tối đa 5 năm, không phân trang; chỉ số tài chính có khoảng 200 metric động/kỳ, annual hoặc quarterly. | **Chưa tích hợp, chưa gọi thử.** Đặc tả hiện ghi `0.2.0-preview.3`; hạng tài khoản và quyền dùng dữ liệu cho VietLens phải được xác nhận. Đặc tả không thay thế kiểm thử độ chính xác, point-in-time, độ phủ hoặc SLA. |
| **SSI FastConnect V3** | Cần đăng ký và key. Token V3 có access/refresh token; endpoint refresh nhận refresh token. Không thấy con số rate limit cố định; tài liệu nêu các header giới hạn và 429. | Daily OHLC từ khi mã giao dịch; intraday 1 năm gần nhất; WebSocket và corporate actions. Response OHLC công bố giá/khối lượng dạng string; tài liệu này chưa xác nhận OHLC V3 đã điều chỉnh hay chưa. | **Chưa tích hợp.** Điều khoản FastConnect API Trading hạn chế sử dụng và cung cấp dữ liệu bên thứ ba; phạm vi key chỉ đọc/data-only cần được SSI xác nhận trước khi chọn làm nguồn public. Thời hạn key 1 năm và tạm dừng sau 90 ngày không có tín hiệu kết nối theo điều khoản. |
| **Hệ sinh thái Vnstock** (`thinh-vu/vnstock` là kho lịch sử; mã công bố hiện hành ở `vnstock-hq`) | Phần mềm kết nối tới nguồn bằng key/tài khoản người dùng; không phải nhà cung cấp dữ liệu. README hiện hành hướng tới Vnstock V6 và tổ chức `vnstock-hq`; điều kiện/license cần đọc trên kênh phát hành hiện tại, không suy từ kho cũ. | Nguồn và phạm vi dữ liệu phụ thuộc phiên bản, tài khoản và API của bên thứ ba; Vnstock nói rõ quyền phần mềm không cấp quyền dùng dữ liệu. | **Không phải dependency runtime của VietLens.** Không cài hoặc đánh giá mã hiện hành từ kho `thinh-vu/vnstock`; dùng tài liệu V6, giữ rõ nguồn, thời điểm nhận và lỗi trong adapter riêng. |
| **FiinGroup Datafeed** | Nhà cung cấp mô tả API tích hợp và yêu cầu liên hệ báo giá; không có giá/giới hạn/SLA công khai trong trang đã xem. | Tài liệu giới thiệu và schema API bao gồm EOD, giá điều chỉnh, foreign flows, chỉ số, tài chính, tin tức/sự kiện và giao dịch tự doanh. | **Chưa tích hợp.** Là ứng viên ưu tiên cho sản phẩm nhiều người dùng, nhưng hợp đồng phải quy định chính xác quyền dùng trong website/app, user cuối, redistribution, lưu trữ, độ trễ, dữ liệu phái sinh, SLA và phí. |
| **KBS** | Các endpoint trong khảo sát cũ là web API; chưa tìm thấy API product terms, quota hoặc SLA chính thức trong lần này. | Có thể là nguồn phụ cho lịch sử, bảng giá và báo cáo tài chính theo khảo sát endpoint cũ. | **Không thấy adapter KBS trong mã hiện tại.** Chưa coi là nguồn có thể dùng cho sản phẩm hoặc fallback đã sẵn sàng. |

## Phát hiện kỹ thuật và dữ liệu cần lưu ý

### DNSE: phân biệt giới hạn tài liệu với hành vi thật

- Hướng dẫn hiện hành công bố tối đa **10 kết nối/user**, **200 streams/connection**, thời lượng tối đa **8 giờ**, ping server mỗi 3 phút và chờ pong tối đa 1 phút. REST hạn mức được công bố theo từng endpoint/key; ví dụ OHLC 50.000 request/giờ và 100.000/ngày. HTTP 429 là vượt rate, 403 `OA-401` là vượt quota ngày.
- Mẫu `auth_success` trong testdata của VietLens có `subscriptions_max:100`; cùng bộ fixture có lỗi server nêu `MAX_CHANNELS_EXCEEDED: max 200 channels`. Đây là các mẫu lưu trong repo, không phải phép đo endpoint mới trong lần rà soát này. Tài liệu công khai và phản hồi/fixture không đồng nhất.
- `services/gateway/internal/realtime/pool.go` cấu hình 200 streams mặc định. `ParseFrame` đọc `subscriptions_max`; pool nay giảm cap theo auth hoặc lỗi server, tính lại các nhóm symbol và reconnect sau lỗi để không coi subscribe bị từ chối là đã hoạt động. Mỗi mã cổ phiếu hiện đăng ký nhiều channel. Trước khi dựa vào sức chứa của pool, cần xác nhận live server đếm subscription hay channel×symbol và đo hành vi khi trả cap 100.
- Pool hiện reconnect sau khi connection bị đóng, auth lại và đăng ký lại. Chưa thấy lịch xoay connection chủ động trước mốc 8 giờ; không nên mô tả đó là “make-before-break rotation”.
- Mã Python của ingest đang pin `version=2026-07-23`; trang xác thực DNSE đã đọc hiển thị ví dụ version `2026-05-07`. Cần đối chiếu version hỗ trợ hiện tại và changelog trước khi đổi pin; ví dụ tài liệu không tự chứng minh version nào mới nhất.

### TCBS: token ngắn hạn nhưng API key có vòng đời riêng

- iFlash đăng ký API key miễn phí theo workflow công khai. Access JWT lấy qua `POST /gaia/v1/oauth2/openapi/token` bằng `apiKey` và iOTP, tối đa 8 giờ.
- API key có hạn dùng riêng: có endpoint tra cứu `expireDate` và endpoint gia hạn; gia hạn yêu cầu iOTP và key đã hết hạn không gia hạn được. Vì vậy cần theo dõi cả JWT lẫn ngày hết hạn API key.
- Tài liệu endpoint cụ thể cho biết `expireDate` theo ISO 8601, múi giờ `+07:00`; thời hạn mới tính từ lúc gia hạn chứ không cộng dồn. Vì phải có iOTP và key hết hạn không gia hạn được, cần cảnh báo hết hạn và quy trình cấp key mới có người vận hành; chưa có cơ sở coi credential này là tự gia hạn unattended.
- Tài liệu market-data bao gồm REST dài hạn và WebSocket bảng giá. Chưa thấy bằng chứng công khai về rate limit số, SLA, độ phủ OHLC đã điều chỉnh hoặc quyền phát lại cho dịch vụ nhiều người dùng.
- WebSocket dùng text frame phân tách `|`, không phải JSON: auth gửi base64 JWT, phải chờ xác nhận trước khi subscribe; heartbeat text riêng với timeout 15 giây và cần tắt control-frame auto-ping. Khi reconnect phải auth/subscribe lại và lấy snapshot đồng bộ. Chi tiết giao thức cùng checklist nằm ở [08](08-api-providers.md) §7.

### FHSC: ứng viên fundamentals cần kiểm thử sâu

- Các GET market-data dùng API key ở header, không cần HMAC; tier 2 HMAC áp dụng cho account/trading. Rate limit phụ thuộc Free/Pro/Enterprise; docs yêu cầu xử lý `429` bằng `X-RateLimit-Reset`, nhưng không công bố con số theo từng tier.
- OHLCV Việt Nam công bố resolution ngày, 5/15/30 phút, 1H và 4H; mốc `from`/`to` là Unix giây. Tài liệu về tự doanh cho phép tối đa 5 năm, 1D, không phân trang; phiên không có giao dịch bị lược khỏi chuỗi. Thiếu bản ghi vì vậy không đồng nghĩa chắc chắn với giá trị zero.
- Phân tích tài chính trả các metric dạng động theo loại doanh nghiệp, nhiều trường có thể null. Phải kiểm tra mã chỉ tiêu, kỳ công bố và thời điểm dữ liệu khả dụng để tránh survivorship/look-ahead bias trước khi dùng cho backtest.

### SSI: refresh token và điều khoản cần đọc đúng phạm vi

- Tài liệu V3 minh họa `expiresAt` và `refreshExpiresAt` dạng epoch milliseconds; refresh bằng `refreshToken`. Dữ liệu OHLC ngày từ khi niêm yết, intraday chỉ một năm gần nhất theo API reference hiện tại.
- SSI công khai header rate-limit và HTTP 429 nhưng không thấy số hạn mức cố định. Giá trả về dạng string cần parse có kiểm soát.
- Điều khoản đã rà soát nói rõ về FastConnect API Trading. Không gán kết luận pháp lý đó cho mọi key market-data-only nếu chưa đọc đúng hợp đồng/scope và chưa có xác nhận SSI.

### Vnstock và VCI: không đồng nhất công cụ, dữ liệu, quyền

- README tại kho `thinh-vu/vnstock` ghi đây là kho lưu trữ lịch sử, không còn là nơi phát triển mã hiện hành; các dự án mã nguồn được công bố tại tổ chức `vnstock-hq`. Không dùng kho cũ làm căn cứ cài đặt hoặc khẳng định phạm vi của V6.
- README Vnstock V6 mô tả rõ chọn nguồn, giữ key phía người dùng, chuẩn hóa schema tại máy khách, lỗi có mã và ngữ cảnh nguồn đi kèm kết quả. Đây là các nguyên tắc đáng tham khảo cho VietLens; phiên bản, giấy phép và điều khoản nguồn phải xác minh tại tài liệu/phát hành V6 hiện hành.
- VietLens đang dùng client VCI tự viết trong `services/py/ingest/.../providers/vci`; package Vnstock không nằm trong luồng runtime đã rà soát. Mã adapter tự giới hạn tốc độ và dừng gọi host sau lỗi 403/418 hoặc một chuỗi timeout. Đây là biện pháp giảm tải, không phải SLA hay bảo đảm VCI chặn/cho phép một lớp IP cụ thể.
- VCI/KBS không phải lựa chọn public-ready chỉ vì endpoint có thể trả JSON không cần key. Cần xác nhận điều khoản nguồn, quyền lưu, quyền hiển thị và quyền phát lại. Việc tự viết adapter cũng không chứng minh được quyền dữ liệu hoặc tính độc lập pháp lý nếu chưa rà soát quy trình phát triển.

## Quyết định theo tình huống

### Tự host, phân tích cuối ngày

1. Dùng `task ingest:slice` để thử pipeline hiện có qua VCI; giữ snapshot, kiểm tra chất lượng và xử lý lỗi thiếu/sửa lại lịch sử.
2. Không gọi VCI là API chính thức, miễn phí dài hạn hay có quyền phân phối. Không cần TCBS token để chạy pipeline hiện tại.
3. Nếu muốn nguồn được tài liệu hóa thay VCI, spike FHSC hoặc TCBS trên key cá nhân; đo sai khác OHLC, corporate actions, điều chỉnh giá, độ sâu lịch sử và quota trước khi viết adapter production.

### Tự host, cần giá realtime

`ingest-rt` dùng DNSE Key/Secret, không cần Trading Token để đọc market data; pool tự auth lại và subscribe sau khi connection đóng. Không yêu cầu người dùng lấy OTP lại mỗi 8 giờ cho luồng market data. Tuy nhiên, rủi ro giới hạn subscription 100/200 và mức phí/quota hiện hành cần xử lý trước khi mở rộng tải.

### Sản phẩm có người dùng khác

Chưa bật phân phối dữ liệu từ các key cá nhân hoặc endpoints web chưa được cấp quyền. Xin xác nhận bằng văn bản về market data rights, dữ liệu đã xử lý, hiển thị, lưu cache/lịch sử, số người dùng, attribution, độ trễ và quyền dùng dữ liệu cho alerts/backtests. Ưu tiên xin đề xuất hợp đồng từ FiinGroup hoặc nhà cung cấp datafeed khác; không coi trang giới thiệu API là giấy phép redistribution.

## Kiểm thử trước khi chọn nguồn

| Bài kiểm thử | Tiêu chí chấp nhận |
|---|---|
| Access, tài khoản và quota | Xác nhận tier, chi phí, giới hạn cụ thể, expiry/revoke, luồng refresh, 401/429 và reset; không để key ở browser/client. |
| OHLC và điều chỉnh | Đối chiếu một rổ HOSE/HNX/UPCOM qua ít nhất hai ngày ex-date; kiểm tra OHLC, volume, giá điều chỉnh/chưa điều chỉnh, đơn vị giá, ngày nghỉ và symbol delisted. |
| Tính thời điểm | Với BCTC/sự kiện, xác nhận ngày công bố và lịch sử phiên bản; backtest chỉ dùng dữ liệu đã khả dụng tại thời điểm đó. |
| Realtime | Đo độ trễ, reconnect, missed ticks, snapshot sau reconnect, ngoài giờ, ATO/ATC và lô lẻ/thỏa thuận; so sánh REST/WebSocket. |
| Quyền sử dụng | Lưu văn bản/điều khoản gắn với key và loại khách hàng; xác nhận riêng quyền xử lý, hiển thị và phân phối cho user cuối. |
| Vận hành | Chạy canary có giới hạn tốc độ, ghi provider/version/received_at, checksum/schema drift và khả năng backfill; không suy từ một lần HTTP 200 thành SLA. |

## Nguồn chính thức đã mở và đối chiếu

- [DNSE — đăng ký và quản lý API key](https://developers.dnse.com.vn/docs/guide/intro/register_guide/), [xác thực](https://developers.dnse.com.vn/docs/guide/intro/authentication/), [rate limits](https://developers.dnse.com.vn/docs/guide/ratelimits/), [market-data WebSocket](https://developers.dnse.com.vn/docs/guide/market-data/connect/) và [điều khoản LightSpeed](https://hdsd.dnse.com.vn/die-u-khoa-n-di-ch-vu-dnse/dieu-khoan-san-pham-dich-vu/dieu-khoan-san-pham-lightspeed-api).
- [TCBS — workflow](https://developers.tcbs.com.vn/docs/v1.0.0/workflow/), [token](https://developers.tcbs.com.vn/docs/v1.0.0/auth/token/), [hạn dùng key](https://developers.tcbs.com.vn/docs/v1.0.0/auth/apikey-info/), [gia hạn key](https://developers.tcbs.com.vn/docs/v1.0.0/auth/apikey-extend/), [OHLCV dài hạn](https://developers.tcbs.com.vn/docs/v1.0.0/stock/bars-long-term/) và [WebSocket bảng giá](https://developers.tcbs.com.vn/docs/v1.0.0/stock/ws-price-board/).
- [FHSC — overview](https://developers.fhsc.com.vn/introduction), [rate limits](https://developers.fhsc.com.vn/rate-limits.md), [lịch sử OHLCV](https://developers.fhsc.com.vn/api-reference/bang-gia-thi-truong/lich-su-gia-co-phieu.md), [tự doanh](https://developers.fhsc.com.vn/api-reference/bang-gia-thi-truong/lich-su-giao-dich-tu-doanh.md) và [phân tích tài chính theo kỳ](https://developers.fhsc.com.vn/api-reference/phan-tich-co-ban/phan-tich-tai-chinh-doanh-nghiep-theo-ky).
- [SSI — OHLC V3](https://developers.ssi.com.vn/docs/api-reference/data-ohlc), [refresh token](https://developers.ssi.com.vn/docs/api-reference/auth-refresh) và [điều khoản FastConnect](https://developers.ssi.com.vn/term-condition).
- [README kho Vnstock lịch sử](https://github.com/thinh-vu/vnstock), [tổ chức mã nguồn Vnstock hiện hành](https://github.com/vnstock-hq) và [tài liệu Vnstock V6](https://vnstocks.com/docs/vnstock/v6).
- [FiinGroup — API Datafeed](https://fiingroup.vn/vi/giai-phap-du-lieu-chung-khoan-api-datafeed-microsite.html), [HOSE Stock V2 schema](https://datafeed.fiingroup.vn/api-giao-dich/co-phieu/co-phieu/hose-stock-v2.md), [tỷ lệ điều chỉnh](https://datafeed.fiingroup.vn/api-giao-dich/co-phieu/co-phieu/ty-le-dieu-chinh-gia.md) và [giao dịch tự doanh](https://datafeed.fiingroup.vn/api-giao-dich/tu-doanh/tu-doanh/giao-dich-tu-doanh.md).

Chi tiết endpoint DNSE/SSI/VCI/KBS và checklist khảo sát trước đây ở [08-api-providers.md](08-api-providers.md); phần còn thiếu là kiểm thử có credential và xác nhận điều khoản, không phải thêm phỏng đoán vào tài liệu.
