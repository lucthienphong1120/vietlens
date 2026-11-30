# 08 · Nghiên cứu API: DNSE · SSI · TCBS · FHSC · Vnstock/VCI/KBS · FiinGroup

> Khảo sát kỹ thuật ban đầu: **2026-11-07**. Rà soát và đính chính: **2026-11-30**. Dùng tài liệu API/điều khoản công khai và mã VietLens; không dùng credential hay gọi dữ liệu trực tiếp trong lần rà soát mới. So sánh và quyết định cập nhật: [16-provider-selection.md](16-provider-selection.md).
> **Chưa kiểm chứng quyền truy cập thực tế, độ ổn định, chất lượng dữ liệu hoặc SLA bằng tài khoản nhà cung cấp.** Ký hiệu: **[XN]** xác nhận từ nguồn chính thức/mã hiện có · **[SL]** suy luận cần kiểm tra.

---

## 0. Tóm tắt điều hành

| | **DNSE LightSpeed** | **SSI FastConnect V3** | **Vnstock / VCI / KBS** |
|---|---|---|---|
| Loại | API chính thức theo tài khoản | API chính thức theo đăng ký/key | Vnstock là phần mềm kết nối (kho cũ không còn hiện hành); VCI/KBS là nguồn riêng |
| Realtime | WebSocket market data | WebSocket V3 | Phụ thuộc nguồn; Vnstock không phải máy chủ dữ liệu |
| Lịch sử OHLC | REST 1m→1W theo tài liệu | Daily từ khi niêm yết; intraday 1 năm theo tài liệu | VCI `gap-chart`; KBS endpoint cần kiểm chứng |
| Fundamentals | Không phải thế mạnh theo catalog đã rà soát | Chưa thấy bộ financial statements trong data API đã xem | VCI/KBS endpoints trong survey; VCI đang được VietLens gọi |
| Chi phí | Không có biểu phí market-data hiện hành được xác nhận trong trang đã rà soát | Chưa xác nhận giá hiện hành | VCI/KBS endpoint không chính thức, không có giá/SLA được rà soát |
| **Quyền bên thứ ba** | Điều khoản yêu cầu chấp thuận bằng văn bản và thủ tục liên quan trước khi phân phối, kể cả dữ liệu đã xử lý | Điều khoản FastConnect API Trading hạn chế chia sẻ; phạm vi key market-data-only cần SSI xác nhận | License Vnstock không cấp quyền nguồn dữ liệu; quyền VCI/KBS chưa xác nhận |
| Rủi ro vận hành | Hạn mức, 8h/connection; giới hạn 100/200 chưa đồng nhất giữa phản hồi và tài liệu | Không có số rate limit công khai trong tài liệu đã xem; cần kiểm tra quyền/key | Endpoint có thể đổi/chặn; không có SLA; không khẳng định mọi IP cloud bị chặn |

### Năm phát hiện làm thay đổi tài liệu thiết kế hiện tại

1. **Rào cản public là quyền dữ liệu, không chỉ là quyền gọi API.** Điều khoản DNSE nêu rõ giới hạn sử dụng và yêu cầu chấp thuận bằng văn bản cho việc cung cấp dữ liệu cho bên thứ ba, kể cả dữ liệu đã xử lý. Điều khoản SSI đã đọc thuộc nhóm FastConnect API Trading; cần xác nhận áp dụng cho scope key chỉ đọc. Không suy rộng điều khoản chưa đọc của TCBS/FHSC/VCI/KBS.
2. **DNSE market data hiện dùng WebSocket; không nhầm với MQTT V1.** Tài liệu hiện tại công bố 200 streams/connection, nhưng fixture `auth_success` trong repo có `subscriptions_max:100`; pool mặc định cấu hình 200 và nay giảm capacity theo negotiated limit. Xem §1.4 và tài liệu 16.
3. **Không coi mốc tắt SSI V2 là đã xác nhận trong lần này.** Ngày 30/06/2027 và các mốc V2 trong khảo sát cũ chưa được đối chiếu lại với changelog/điều khoản chính thức hiện hành; không dùng làm deadline triển khai tới khi xác minh.
4. **Kho Vnstock trên tài khoản cá nhân là lịch sử.** README hiện tại của `thinh-vu/vnstock` hướng tới tài liệu V6 và tổ chức `vnstock-hq`; không cài bản hiện hành từ kho cũ. V6 nhấn mạnh chọn nguồn tường minh, chuẩn hóa dữ liệu cục bộ, lỗi có mã và source context; quyền phần mềm không cấp quyền dữ liệu bên thứ ba.
5. **Có ứng viên mới đáng đánh giá.** TCBS có đăng ký API key miễn phí theo workflow, token JWT tối đa 8 giờ qua iOTP và API key có vòng đời riêng. FHSC có market data, lịch sử tự doanh tối đa 5 năm/không phân trang và bộ phân tích tài chính theo kỳ. FiinGroup công bố datafeed tích hợp ứng dụng nhưng không nêu giá công khai. Cả ba vẫn cần spike/điều khoản trước khi chọn.

---

## 1. DNSE LightSpeed API (V2)

**Nguồn:** https://developers.dnse.com.vn (thêm `.md` vào URL để lấy markdown) · https://hdsd.dnse.com.vn · Spec + SDK: https://github.com/dnse-tech/openapi-sdk

### 1.1 Đăng ký và credential [XN]
- **Điều kiện:** có tài khoản CK DNSE ở trạng thái ACTIVE.
- **Cá nhân:** vào EntradeX Web → Thông tin tài khoản → LightSpeed API → Đăng ký, chọn Smart OTP hoặc Email OTP. Tài khoản đăng nhập bằng Google thì không đăng ký được.
- **Tổ chức:** gửi email tới hello@dnse.com.vn ("Đề nghị sử dụng dịch vụ LightSpeed API"), sau đó ký hợp đồng giấy.
- **Credential:** gồm `API Key` và `API Secret`. Secret chỉ hiện một lần; tạo lại key thì key cũ mất hiệu lực ngay.
- **Trading token** (OTP, sống 8 giờ): chỉ cần khi đặt lệnh. **Market data không cần.**
- **Sandbox** (`sb-openapi.dnse.com.vn`, OTP `666666`): chỉ có order/position, **không có market data**.
- **Chi phí:** không tìm thấy biểu phí market-data hiện hành trong các trang đã kiểm tra; hỏi DNSE theo loại tài khoản và mục đích sử dụng. Không ghi “miễn phí lâu dài” nếu chưa có xác nhận bằng văn bản.

### 1.2 Xác thực REST, base URL `https://openapi.dnse.com.vn` [XN]
Mỗi request cần các header sau:
```
x-api-key: <API_KEY>
Date: <RFC1123 UTC>            # lệch tối đa ±1 phút; vài trang ghi X-Aux-Date → cần thử
version: 2026-07-23            # giá trị đang pin trong code; đối chiếu changelog trước khi nâng
X-Signature: Signature keyId="<KEY>",algorithm="hmac-sha256",headers="(request-target) date",signature="<SIG>",nonce="<NONCE>"
```
Cách tính `SIG`:
1. Ghép chuỗi `"(request-target): get /price/ohlc\ndate: <Date>\nnonce: <uuid4-hex>"`.
2. Ký HMAC-SHA256 bằng Secret, rồi Base64.
3. URL-encode riêng các ký tự `+ / =`.

Nonce phải mới ở mỗi request. Lỗi xác thực trả `OA-400`.

### 1.3 Endpoint market data [XN]

| API | Endpoint | Tham số chính | Response | Rate/h · Quota/ngày |
|---|---|---|---|---|
| OHLC lịch sử | `GET /price/ohlc` | symbol, type (STOCK/DERIVATIVE/INDEX), resolution (1,3,5,15,30,1H,1D,1W), from, to (unix giây) | `t,o,h,l,c,v[]` + `nextTime` | 50k · 100k |
| Khớp lệnh | `GET /price/{sym}/trades`, `/trades/latest` | boardId, from, to, limit | matchPrice, matchQtty, side, avgPrice, totalVolumeTraded… + `nextPageToken` | 10k · 100k |
| Bid/ask | `GET /price/{sym}/quotes`, `/quotes/latest` | boardId, from, to, limit | bid[]/offer[] {price, quantity} | 10k · 100k |
| Volume profile | `GET /price/{sym}/trades/volume-profile` | boardId, time | price, buyVol, sellVol, accumulatedVol | 10k · 100k |
| Security def | `GET /price/{sym}/secdef` | boardId | basic/ceiling/floorPrice, status, listingDate | 1k · 10k |
| Giá đóng cửa | `GET /price/{sym}/close` | boardId | closePrice, time | 1k · 10k |
| Giá dự khớp | `GET /price/{sym}/expected-price` | from, to | expectedTradePrice/Quantity | 10k · 100k |
| Khối ngoại | `GET /price/{sym}/foreign-trading` | from, to, limit | buy/sell vol và amount, room còn lại | 10k · 100k |
| Chỉ số | `GET /price/{index}/market-index` | from, to, limit | value, change, số mã tăng/giảm/trần/sàn, KL và GT | 1k · 10k |
| Danh mục mã | `GET /market/instruments` | marketId (STO/STX/UPX/DVX/HCX), securityGroupId, indexName | symbol, shortName, listedDate, indexName[] | 1k · 10k |
| Phiên GD | `GET /market/trading-session` | boardId | tradingSessionId, eventId | 1k · 10k |
| Ngày làm việc | `GET /market/working-dates` | (không có) | workingDates[] | 100 · 1k |
| Sự kiện quyền | `GET /market/corporate-actions` | pageIndex, pageSize | exDate, recordDate, description | (không ghi) |

- Vượt rate: HTTP 429. Vượt quota ngày: HTTP 403 `OA-401`. Response có header `X-RateLimit-*`.
- Nhóm Account, Position, Order có đủ tài liệu nhưng VietLens không cần.

### 1.4 Realtime: WebSocket `wss://ws-openapi.dnse.com.vn/v1/stream?encoding=json|msgpack` [XN]
1. Server gửi `welcome`. Client phải gửi lệnh auth trong vòng **30 giây**:
   `{"action":"auth","api_key","signature":hex(HMAC(secret,"{key}:{ts}:{nonce}")),"timestamp","nonce"}`
2. Server trả `auth_success`, trong đó có `rate_limit`. Tài liệu WebSocket hiện hành ghi 200 streams/connection; fixture `auth_success` trong repo ghi `subscriptions_max:100`. Dùng giới hạn thương lượng từ server và xác nhận theo tài khoản, không giả định 100 hay 200 là thống nhất.
3. Subscribe: `{"action":"subscribe","channels":[{"name":"tick.G1.json","symbols":["ACB","HPG"]}]}`

| Channel | Nội dung |
|---|---|
| `tick.{board}` / `tick_extra.{board}` | Khớp lệnh (bản extra có thêm side và avgPrice) |
| `top_price.{board}` | Bid/ask: HOSE 3 mức, HNX/UPCOM 10 mức |
| `ohlc.{res}` / `ohlc_closed.{res}` | Nến đang hình thành / nến đã đóng |
| `market_index.{idx}` | Chỉ số, cập nhật mỗi 5 giây |
| `estimated_market_index.VN30`, `market_index_influence.{idx}.{n}` | VN30 ước tính, top mã ảnh hưởng chỉ số |
| `foreign.{board}`, `expected_price.{board}`, `session…`, `security_definition.{board}` | Khối ngoại, giá dự khớp ATO/ATC, chuyển phiên, secdef (gửi khoảng 8h và 20h) |

- `boardId`: G1 là lô chẵn, G4 lô lẻ, T* là thoả thuận.
- **Giới hạn kết nối:**
  - Tài liệu công khai ghi tối đa 10 kết nối mỗi user và 200 streams mỗi kết nối.
  - Fixture đã lưu trong VietLens có `auth_success.subscriptions_max=100` và một thông báo lỗi giới hạn 200 channels. Đây là mẫu trong repo, không phải phép đo mới; cần kiểm tra hành vi thực tế. Pool mặc định cấu hình 200, nay tự giảm theo `subscriptions_max` và phân hoạch lại; cần kiểm chứng live vì fixture/tài liệu khác nhau.
  - Mỗi kết nối sống tối đa 8 giờ, sau đó bị đóng với close code 1008.
- **Ping/pong:** server ping mỗi 3 phút, client phải trả pong trong 60 giây.
- **Close code 1013:** client tiêu thụ quá chậm.
- **Reconnect:** phải auth lại và subscribe lại từ đầu.
- **V1 (cũ):** MQTT tại `datafeed-lts-krx.dnse.com.vn:443/wss`, username là investorId, password là JWT lấy từ username/password của tài khoản CK. **Không dùng.**

### 1.5 Điều khoản [XN]
Nguồn: [Điều khoản LightSpeed API](https://hdsd.dnse.com.vn/die-u-khoa-n-di-ch-vu-dnse/dieu-khoan-san-pham-dich-vu/dieu-khoan-san-pham-lightspeed-api)

- **Khoản (đ):** dữ liệu "chỉ được phục vụ cho mục đích giao dịch chứng khoán của Khách hàng". Không được cung cấp cho bên thứ ba, kể cả dữ liệu đã xử lý. Muốn phân phối phải có văn bản chấp thuận của DNSE, và tuân thủ thủ tục với Sở giao dịch.
- **Khoản (e):** DNSE có thể yêu cầu IP riêng hoặc VPN.
- **Khoản (k):** DNSE có thể ngừng dịch vụ mà không báo trước.

### 1.6 SDK
- `dnse-tech/openapi-sdk`: Python và JS (Node 18+), có spec YAML. Repo không có file LICENSE.
- PyPI: `dnse-sdk-openapi` 2.4.1.
- `dnse-tech/dnse-py`: client async, MIT.
- Hỗ trợ cộng đồng qua Discord.

---

## 2. SSI FastConnect (khuyến nghị dùng V3)

**Nguồn:** https://developers.ssi.com.vn (V3) · https://guide.ssi.com.vn/ssi-products (V2, có `llms.txt`) · SDK V3: https://github.com/SSI-Securities-Inc

### 2.1 Đăng ký [XN]
- **Điều kiện:** có tài khoản CK SSI. Đăng ký tại chi nhánh hoặc qua hotline 1900545471.
- **Kích hoạt:** email kích hoạt đến sau 2–4 giờ làm việc. Sau đó ký hợp đồng điện tử, xác nhận OTP, và tạo key trên Developer Portal.
- **Credential V3:** `client_id`, `apiKey`, `apiSecret`. Có thể tạo key theo scope, ví dụ key chỉ đọc data. Key UAT và Production tách riêng (UAT chưa mở).
- **V2:** `ConsumerID`, `ConsumerSecret`, `PrivateKey` (key RSA, chỉ dùng cho Trading). **Bắt buộc whitelist IP cố định.** Chưa rõ V3 có yêu cầu này không.
- **Chi phí:** chưa xác nhận biểu phí hiện hành từ nguồn chính thức trong lần rà soát này.
- **Thời hạn:** key hiệu lực 1 năm. Bị tạm ngưng nếu **90 ngày không kết nối**, nên nếu chỉ dùng làm nguồn dự phòng thì cần job keep-alive.

### 2.2 Xác thực V3 [XN]
- **Lấy token:** `POST https://api.ssi.com.vn/api/v3/auth/token` với body `{"apiKey","apiSecret"}`. Market data không cần OTP.
- **Response:** `{tokenType:"Bearer", accessToken, expiresAt, refreshToken, refreshExpiresAt}`.
- **Làm mới token:** `POST /api/v3/auth/refresh`.
- **Header cho REST:** `Authorization: Bearer <token>`.
- **Lưu ý:** ví dụ response refresh trên tài liệu V3 hiện dùng epoch milliseconds (`expiresAt`, `refreshExpiresAt`). Xác nhận đơn vị trong response thật; không diễn giải nhầm milliseconds thành giây.
- **V2:** `POST https://fc-data.ssi.com.vn/api/v2/Market/AccessToken` với body `{consumerID, consumerSecret}`. Token là JWT RS256, sống lâu hơn 1 giờ.

### 2.3 REST data V3: `https://api.ssi.com.vn/api/v3/data/` [XN]
- Ngày dạng `YYYY/MM/DD`.
- Phân trang bằng `pageIndex` và `pageSize`.
- Response có header `X-RATELIMIT-LIMIT`, `X-RATELIMIT-REMAINING`, `X-RATELIMIT-RESET`. Vượt hạn mức trả 429. **SSI không công bố con số rate limit.**

| Endpoint | Tham số | Ghi chú |
|---|---|---|
| `GET securitiesByBoard` | một trong ba: symbol, board, index | Danh sách mã |
| `GET securitiesSummary` | symbol hoặc index, from, to | OHLC, KL và GT khớp lệnh/thoả thuận, khối ngoại, room [3RD về tên trường] |
| `GET indexList` | board | |
| `GET indexSummary` | board hoặc index, tradingDate | |
| `GET ohlc` | symbol, from, to, timeFrame (1m,3m,5m,15m,30m,1h,1d) | **Daily: lấy được từ khi niêm yết. Intraday: chỉ 1 năm gần nhất** |
| `GET masterdata` | from, to | Giá trần, sàn, tham chiếu đầu ngày |
| `GET corporateActions` | symbol, from, to (**tối đa 5 ngày**), language | Cổ tức, thưởng, phát hành thêm |

**V2 (`/api/v2/Market/`, chỉ để tham khảo):**
- Các endpoint: `Securities`, `SecuritiesDetails`, `IndexComponents`, `IndexList`, `DailyOhlc`, `IntradayOhlc`, `DailyIndex`, `DailyStockPrice`.
- `DailyStockPrice` có trường **`ClosePriceAdjusted`** (giá đã điều chỉnh), khối ngoại, và tổng mua/bán.
- Phân trang tối đa 10 trang × 1000 bản ghi.
- Mọi giá trị số trả về dạng **string**.

### 2.4 Streaming [XN]
**V3: `wss://stream.ssi.com.vn`**
- Định dạng message: `{"method":"SUBSCRIBE|UNSUBSCRIBE|PING|PONG","channel":"DATA","topics":[...]}`.
- **Các topic:** `trade`, `trade.index`, `indexsummary`, `quote`, `room`, `put`, `oddlot`, `market`.
- **Cú pháp topic:** `trade.[vn30|hose|SYM-SYM|*]@[tick|1m|5m]`.
- **Message dùng key rút gọn:** `s` mã, `t` thời gian, `p` giá, `q` khối lượng, `a` giá trung bình, `si` bên B/S, `o/h/l/c/v`.
- **Ping:** server ping mỗi 30 giây. Reconnect phải subscribe lại.
- **Scope:** mỗi topic cần scope tương ứng trên key, ví dụ `stream:DATA:<topic>`.

**V2: SignalR classic tại `fc-datahub.ssi.com.vn`, hub `FcMarketDataV2Hub`**
- Client gọi `SwitchChannels("X:SSI-ACB")` để chọn kênh.
- **Các kênh:**
  - `F`: trạng thái mã.
  - `X-QUOTE`: bid/ask, HOSE 3 mức, HNX 10 mức.
  - `X-TRADE`, `X`: khớp lệnh / snapshot gộp.
  - `R`: room ngoại.
  - `MI`: chỉ số.
  - `B`: nến OHLCV.
  - `OL`: lô lẻ.
- `Content` là chuỗi JSON lồng bên trong JSON, nên phải parse hai lần.

### 2.5 Trading (VietLens không cần)
- **V3:** auth/OTP, đặt/sửa/huỷ lệnh, đặt theo lô tối đa 50 lệnh, orderBook, position, balance, lệnh điều kiện FCO. Có WebSocket trading. Lệnh ghi phải ký `X-Signature` (RSA-SHA256).

### 2.6 Điều khoản [XN]
Nguồn: https://developers.ssi.com.vn/term-condition

- Điều khoản được mở có tên “Điều khoản và Điều kiện Đăng ký Dịch vụ Fast Connect API”. Mục 3 nêu nghĩa vụ khách hàng của **Fast Connect API Trading**: dữ liệu chỉ phục vụ giao dịch chứng khoán của khách hàng, không cung cấp cho bên thứ ba dù nguyên gốc hay đã xử lý.
- Mục 4.3 cho phép SSI ngừng dịch vụ theo quyết định của SSI.
- Không đủ căn cứ từ trang này để kết luận điều khoản áp dụng y hệt cho mọi API key chỉ đọc market data hoặc mọi hợp đồng đối tác. Trước khi chọn SSI cho VietLens public, yêu cầu SSI xác nhận bằng văn bản phạm vi áp dụng cho đúng sản phẩm/scope key.

### 2.7 SDK V3
- Python: `pip install ssi-sdk`.
- **Go:** `github.com/SSI-Securities-Inc/ssi-sdk-go/v3`. Hợp với gateway Go.
- **Node/TS:** `@ssi.developer/ssi-sdk`. Hợp với TanStack Start.
- .NET: `SSIDeveloper.FastConnect.Sdk`.
- Tên package/SDK được ghi từ khảo sát trước; trước khi thêm dependency hãy xác nhận version, license và trạng thái hỗ trợ tại repo/portal chính thức. Chưa xác minh lại ngày phát hành hoặc mốc kết thúc hỗ trợ V2 trong lần này.

---

## 3. Vnstock, VCI và KBS

### 3.1 Tình trạng và phạm vi giấy phép [XN]
- README của `thinh-vu/vnstock` ghi đây là kho lịch sử, không còn là nơi phát triển mã hiện hành; tài liệu và phát hành mới hướng tới Vnstock V6 và tổ chức `vnstock-hq`.
- Vnstock là công cụ kết nối/chuẩn hóa phía người dùng, không phải một “Vnstock data API” độc lập; nguồn và phạm vi phụ thuộc phiên bản hiện hành, tài khoản và điều khoản từng provider.
- Không suy giấy phép của Vnstock V6 từ repo lịch sử hoặc các bản cũ; kiểm tra license/điều kiện ở kênh phát hành hiện tại. Dù được quyền dùng phần mềm, vẫn cần quyền riêng từ provider dữ liệu.
- License phần mềm không cấp quyền đối với dữ liệu, API, chỉ số hoặc nội dung nguồn bên thứ ba. VietLens không dùng Vnstock trong runtime ingest hiện tại.
- **Đính chính:** khảo sát 07/11 nêu PyPI quarantine, ghi file cấu hình AI, telemetry và giới hạn phiên bản như sự kiện hiện hành. Lần rà soát này không có nguồn gốc hiện hành để xác minh các khẳng định đó; không dùng chúng làm kết luận hoặc căn cứ chọn provider. Cũng không mặc định các giới hạn của Vnstock 4.x/community áp dụng cho thư viện và gói hiện hành.

### 3.2 VCI / Vietcap và KBS: ghi chú adapter lịch sử

Các bảng endpoint dưới đây là ghi chú kỹ thuật từ khảo sát mã thư viện 4.x và các phản hồi đã quan sát; **không phải API contract, cam kết của VCI/KBS hoặc quyền sử dụng**. VietLens gọi trực tiếp một số VCI endpoints bằng client riêng; trong mã ingest hiện tại không thấy adapter KBS. Bảng cũ không nên được hiểu là các provider này đang được Vnstock/runtime sử dụng hoặc còn được V6 hỗ trợ.

#### 3.2.1 Snapshot thư viện 4.x được dùng trong khảo sát cũ

Các ghi chú dưới đây mô tả snapshot thư viện 4.x nêu trong khảo sát ban đầu, không phải danh sách tính năng hoặc giá/license của sản phẩm Vnstock hiện hành. “TCBS đã bị loại” chỉ nói về snapshot đó; không dùng khảo sát cũ để khẳng định V6 có hay không hỗ trợ TCBS. Đối chiếu tài liệu V6 và điều kiện license trước khi spike.

| Module | VCI | KBS |
|---|---|---|
| `Quote.history(start,end,interval,count_back)` → time, open, high, low, close, volume | ✓ | ✓ (cả 6 chỉ số) |
| `Quote.intraday` → time, price, volume, match_type | ✓ | ✓ |
| `Quote.price_depth` | ✗ (chỉ còn khai báo map, không có method) | ✗ |
| `Listing`: all_symbols, theo sàn/ngành/nhóm, ICB, CW, bond, futures | ✓ | ✓ (có thêm ETF) |
| `Company`: overview, shareholders, officers, subsidiaries, affiliate, news, events (KBS có thêm capital_history, insider_trading) | ✓ | ✓ |
| `Finance`: balance_sheet, income_statement, cash_flow, ratio. Dạng wide, khác schema theo ngành (ngân hàng, chứng khoán, bảo hiểm, thường) | ✓ | ✓ |
| `Trading.price_board` → giá trần/sàn/tham chiếu, OHLC, 3 mức bid/ask, khối ngoại | ✓ | ✓ |

**Giới hạn lịch sử của snapshot:** mã community 4.x được khảo sát có giới hạn Finance 4 kỳ (`effective_limit = 4`). Không suy ra giới hạn này áp dụng cho phiên bản hiện hành hoặc nguồn khác; kiểm tra package/version và quyền cụ thể trước khi dùng.

### 3.3 Endpoint gốc (REST/JSON, không cần auth) [XN theo mã nguồn, chưa kiểm tra còn sống]

**VCI / Vietcap**
- **Header:** `Referer` và `Origin` là `https://trading.vietcap.com.vn/`, kèm User-Agent giống trình duyệt.
- **Finance cần cookie:** gọi `GET /priceboard` trước để lấy cookie.
- **GraphQL** `data-mt/graphql`: trả **403 từ 04/2026**, không còn dùng.

| Chức năng | Endpoint |
|---|---|
| OHLCV | `POST trading.vietcap.com.vn/api/chart/OHLCChart/gap-chart` với body `{"timeFrame":"ONE_DAY\|ONE_HOUR\|ONE_MINUTE","symbols":[..],"to":epoch,"countBack":N}` |
| Intraday | `POST …/api/market-watch/LEData/getAll` với body `{symbol, limit, truncTime}` |
| Bảng giá | `POST …/api/price/symbols/getList` với body `{symbols:[..]}` |
| Danh sách mã | `GET …/api/price/symbols/getAll`, `…/getByGroup?group=VN30\|HOSE\|CW…` |
| Company | `GET iq.vietcap.com.vn/api/iq-insight-service/v1/company/details?ticker=`, `/company/{sym}/shareholder`, `/shareholder-structure`, `/relationship` |
| News, events | `GET …/v1/news?ticker=&fromDate=&toDate=&page=&size=`, `…/v1/events?ticker=&eventCode=DIV,ISS…` |
| BCTC | `GET …/v1/company/{sym}/financial-statement?section=BALANCE_SHEET\|INCOME_STATEMENT\|CASH_FLOW`; ratio ở `/statistics-financial`; từ điển chỉ tiêu ở `/financial-statement/metrics` |
| Ngành ICB | `GET …/v1/sectors/icb-codes`, `…/v2/company/search-bar` |

**KBS** (base `https://kbbuddywts.kbsec.com.vn/iis-server/investment`)

| Chức năng | Endpoint |
|---|---|
| OHLCV | `GET /stocks/{sym}/data_{1P\|5P\|15P\|30P\|60P\|day}?sdate=DD-MM-YYYY&edate=…`; chỉ số dùng `/index/{sym}/data_*` |
| Intraday | `GET /trade/history/{sym}?page=&limit=` |
| Bảng giá | `POST /stock/iss` với body `{"code":"FPT,VNM"}`; phái sinh dùng `/derivative/iss` |
| Listing | `GET /stock/search/data`, `/sector/all`, `/sector/stock`, `/index` |
| Company | `GET /stockinfo/profile/{sym}?l=1` (gộp mọi mục), `/stockinfo/event/{sym}`, `/stockinfo/news/{sym}`, `/stockinfo/news/internal-trading/{sym}` |
| BCTC | `GET /stock/finance-info/{sym}?type=CDKT\|KQKD\|LCTT\|CSTC&termtype=1\|2&page=&pageSize=&unit=1000`. **Có phân trang, nên về kỹ thuật lấy được lịch sử dài** [SL] |

**Các nguồn phụ:**
- MSN: `assets.msn.com/service/Finance`, apikey lấy động.
- FMarket: `api.fmarket.vn/res/products`.
- Giá vàng SJC/BTMC.
- Tỷ giá Vietcombank: `vietcombank.com.vn/api/exchangerates/exportexcel`.

### 3.4 Chặn truy cập và độ ổn định
- VCI/KBS endpoints trong survey không có SLA hoặc quota chính thức được xác nhận ở lần rà soát này.
- Mã VCI client của VietLens đặt giới hạn request theo host, retry có hạn và ngắt gọi host khi gặp 403/418 hoặc nhiều timeout liên tiếp. Comment trong code ghi nhận một lần IQ host timeout rồi trả 418 vào 13/11/2026. Một trường hợp này không chứng minh mọi IP cloud bị chặn.
- Endpoint hoặc schema có thể đổi; do đó cần canary, lưu phản hồi mẫu và kiểm tra đối soát dữ liệu. Không suy ra quyền truy cập/phân phối từ việc endpoint không yêu cầu API key.

### 3.5 Giấy phép và quyền dữ liệu [XN]
- Tham chiếu [README kho Vnstock lịch sử](https://github.com/thinh-vu/vnstock), [tổ chức mã nguồn hiện hành](https://github.com/vnstock-hq) và [tài liệu Vnstock V6](https://vnstocks.com/docs/vnstock/v6); kiểm tra license của đúng bản phát hành trước khi tích hợp.
- Dùng Vnstock trong phần mềm hoặc sản phẩm cung cấp khả năng truy xuất cho bên thứ ba cần đối chiếu chính xác license và phạm vi ngoại lệ. Dùng một thư viện để gọi API không mở rộng quyền nguồn.
- API VCI/KBS truy cập được không đồng nghĩa được phép lưu, hiển thị hoặc phân phối; cần xem điều khoản của chính nguồn và yêu cầu xác nhận. “Clean-room” là mô tả quy trình kỹ thuật, không phải kết luận pháp lý.

---

## 4. Khuyến nghị cập nhật chiến lược nguồn

| Giai đoạn | Lựa chọn | Điều kiện / trạng thái |
|---|---|---|
| Dev, EOD | VCI qua client hiện có | Đã có trong Python ingest; endpoint không chính thức, chưa xác nhận quyền sử dụng hoặc SLA. |
| Dev, realtime | DNSE LightSpeed | `ingest-rt` riêng dùng DNSE; không phải adapter DNSE tổng quát trong Gateway. Cần xác minh giới hạn subscription thực tế; reconnect sau khi đóng không phải xoay chủ động. |
| Spike provider có tài liệu | TCBS hoặc FHSC | Chưa tích hợp. Đo chất lượng, quota, expiry, điều chỉnh giá, coverage và điều khoản trước khi triển khai adapter. |
| Nhiều người dùng / thương mại | Datafeed theo hợp đồng | Lấy văn bản cấp quyền cho downstream use, API/app, số người dùng, dữ liệu hiển thị/đã xử lý, lưu trữ, độ trễ, SLA và phí. FiinGroup là ứng viên để xin đề xuất, không phải đã có license. |

**Hiện trạng mã cần giữ đúng trong tài liệu:**
- VCI runtime nằm trong `services/py/ingest/.../providers/vci`; không phải Vnstock dependency. Chưa thấy KBS, TCBS, FHSC hoặc SSI adapters trong runtime.
- `services/gateway/cmd/ingest-rt` dùng `internal/realtime` cho DNSE stream. `services/gateway/internal/provider/dnse` vẫn trả `ErrNotImplemented` cho quotes/bars/subscribe.
- Mỗi mã trong pool đăng ký nhiều kênh; tài liệu DNSE ghi 200 streams/connection trong khi fixture `auth_success` của repo ghi 100. Pool nay hạ capacity theo negotiated cap và reconnect sau lỗi subscribe để không âm thầm đánh dấu kênh bị từ chối là đã hoạt động. Vẫn cần kiểm chứng live cách server đếm channel×symbol.
- Connection reconnect sau khi bị server đóng; code hiện tại không chủ động make-before-break trước thời hạn 8 giờ.
- Dữ liệu phải chuẩn hóa đơn vị, giá điều chỉnh/chưa điều chỉnh, timestamp, null/missing, nguồn và `received_at`; schema endpoint không đủ để chứng minh chất lượng hay point-in-time.

---

## 5. Danh sách cần kiểm thử thực tế

**Quyền sử dụng và chi phí (ưu tiên 1)**
1. Hỏi DNSE, SSI, TCBS và FHSC về quyền dùng dữ liệu đã xử lý, hiển thị cho user cuối, lưu cache/lịch sử, số user, độ trễ, attribution và phí; xác định đúng loại key và sản phẩm được đăng ký.
2. Xin báo giá/hợp đồng FiinGroup Datafeed hoặc vendor khác; yêu cầu điều khoản redistribution trong sản phẩm cụ thể, không chỉ quyền gọi API.
3. Rà soát điều khoản nguồn VCI/KBS và license phần mềm Vnstock tách biệt; hỏi luật sư về market-data rights HOSE/HNX/VNX nếu xây dịch vụ public.

**DNSE**
4. Ghi `auth_success.rate_limit.subscriptions_max`, giới hạn khi subscribe và quy tắc đếm channel×symbol; so sánh với fixture repo và regression test pool. Xác nhận bằng kiểm thử live có kiểm soát.
5. Kiểm tra version REST hiện hành, header ngày, chiều sâu `/price/ohlc`, phân trang `nextTime`, đơn vị giá/timestamp và dữ liệu ngoài giờ.

**SSI**
6. Ghi rate limit từ header `X-RATELIMIT-*`, `pageSize` tối đa và retry; xác nhận giá V3 đã điều chỉnh chưa, whitelist IP, corporate actions/market-file và scope dữ liệu của key.

**FHSC / TCBS**
7. FHSC: kiểm tra phân trang OHLC, dữ liệu tự doanh 5 năm không phân trang, mã metric/ngày công bố, quota theo tier và timestamp.
8. TCBS: kiểm tra expiry/renewal API key, JWT expiry, rate limit, lịch sử/adjusted bars và reconnect WebSocket.

**VCI / KBS nếu được phép kiểm thử**
9. Xác nhận endpoint/schema, header, chiều sâu, điều chỉnh lịch sử và rate-limit; không thử né chặn hoặc dùng proxy để vượt biện pháp bảo vệ.

---

## 6. Rà soát nguồn và hiện trạng (30/11/2026)

Đã mở tài liệu chính thức DNSE authentication/rate limits/WebSocket/terms; SSI V3 OHLC/refresh/terms; TCBS workflow/token/key expiry and extension/long-term bars/WebSocket; FHSC overview/rate limits/OHLC/proprietary history/financial analysis; Vnstock current docs/license; và FiinGroup API Datafeed/schema. Mở được tài liệu không đồng nghĩa đã gọi API thành công.

Trong runtime hiện tại, VCI được dùng cho ingest ngày/fundamentals; DNSE dùng cho lịch giao dịch và tiến trình realtime riêng. Không thấy adapter runtime cho KBS, TCBS, FHSC hoặc SSI. DNSE generic provider vẫn là stub. Không suy ra endpoint VCI miễn phí dài hạn, có SLA hoặc được phép phân phối chỉ vì không cần API key.

## 7. Bổ sung nghiên cứu sâu: vòng đời credential, giao thức và schema

Các điểm dưới đây được đối chiếu lại với trang tài liệu chính thức và mã VietLens. Đây vẫn là nghiên cứu tài liệu, không phải kiểm thử với tài khoản nhà cung cấp.

### 7.1 TCBS iFlash: hai vòng đời credential và WebSocket dạng text

- **Tách hai hạn dùng:** Access JWT sống tối đa 8 giờ và được lấy bằng API Key + iOTP. API Key có hạn dùng riêng; endpoint `apikey/info` trả `expireDate` ISO 8601 theo múi giờ `+07:00`. Gia hạn cần iOTP, tính hạn mới từ lúc gia hạn (không cộng dồn), và key đã hết hạn không thể gia hạn—phải tạo key khác trên TCInvest. Vì vậy vận hành phải theo dõi cả JWT lẫn ngày hết hạn API Key; không thể chỉ dùng refresh loop kiểu OAuth server-to-server.
- **Ràng buộc tương tác:** lấy JWT cần mã iOTP của người dùng. Điều này phù hợp với spike tự host có người vận hành, nhưng chưa chứng minh phù hợp cho ingest unattended lâu dài hoặc dùng một credential cá nhân phục vụ nhiều người.
- **WebSocket không phải JSON:** tài liệu bảng giá mô tả text frame phân tách bằng `|`; auth là `d|a|||<base64(JWT)>`, cần đợi phản hồi xác thực thành công rồi mới subscribe. Heartbeat cũng là text protocol; tài liệu yêu cầu tắt WebSocket control-frame auto-ping của thư viện và nêu timeout 15 giây. Sau reconnect cần auth lại, khôi phục subscriptions và lấy snapshot để đồng bộ trạng thái.
- **Dữ liệu nến dài hạn:** endpoint `bars-long-term` dùng `resolution=D|W|M`, `to` là epoch giây và `countBack`; response có `tradingDate` UTC. Tài liệu không xác nhận trường OHLCV là adjusted hay không, cũng không đưa số quota/SLA. Phải đối chiếu qua ngày chia cổ tức/phát hành trước khi dùng làm chuỗi giá cho chỉ báo/backtest.

### 7.2 FHSC: API thị trường đơn giản hơn, schema cơ bản có độ biến thiên

- OpenAPI đang công bố version `0.2.0-preview.3`. GET market-data dùng API key `X-FH-APIKEY`; HMAC được mô tả cho nhóm account/trading. Rate limit khác nhau theo tier Free/Pro/Enterprise; tài liệu nêu HTTP 429 và `X-RateLimit-Reset`, không nêu con số request/phút cụ thể.
- Endpoint phân tích tài chính trả khoảng 200 mã chỉ tiêu/row, danh sách field thay đổi theo loại hình doanh nghiệp và có nhiều giá trị `null`. Không map toàn bộ vào schema cố định bằng tên cột suy đoán; lưu raw/version schema, lập dictionary metric có kiểm soát, và giữ kỳ/năm công bố cùng ngày dữ liệu thực sự khả dụng.
- Lịch sử tự doanh hỗ trợ tối đa 5 năm, `1D`, không phân trang; phiên không có giao dịch bị lược khỏi chuỗi. Khi dựng daily time series phải reindex theo lịch giao dịch và phân biệt “không có dòng” với “giá trị 0”.

### 7.3 FiinGroup Datafeed: độ phủ schema hữu ích, nhưng quyền sử dụng vẫn là điều khoản hợp đồng

- Trang sản phẩm mô tả tích hợp API vào hệ thống, website và ứng dụng; schema HOSE Stock V2 công khai các trường giá thô và giá điều chỉnh, dữ liệu khối ngoại khớp lệnh/thỏa thuận, cùng volume/value. Đây là tín hiệu phù hợp để đưa FiinGroup vào vòng xin proposal cho sản phẩm nhiều người dùng, không phải bằng chứng về SLA, lịch sử đầy đủ, phí hoặc quyền redistribution cụ thể của VietLens.
- Khi hỏi báo giá, yêu cầu xác nhận rõ: nhóm dữ liệu/sàn, lịch sử và độ trễ, giới hạn API, lịch sửa dữ liệu, quyền lưu/cache, hiển thị cho user cuối, tạo chỉ báo/tín hiệu, backtest và xuất báo cáo; yêu cầu mẫu payload có version và quy trình thông báo schema drift.

### 7.4 DNSE: phân biệt luồng runtime với adapter Gateway còn dang dở

- Tiến trình `cmd/ingest-rt` hiện dùng `encoding=json`; package `internal/provider/dnse` còn một hằng URL `encoding=msgpack` cùng TODO cho WebSocket, không phải đường runtime realtime đã xác minh. Tài liệu self-host được chỉnh theo URL JSON của `ingest-rt`.
- `ingest-rt` mặc định `RT_PER_CONN=200`, tối đa 10 kết nối. Pool đã dùng `auth_success.rate_limit.subscriptions_max` và cap trong lỗi để giảm capacity, phân hoạch lại và reconnect sau subscribe bị từ chối. Mỗi mã hiện gắn nhiều kênh, còn cách DNSE tính quota theo channel hay channel×symbol phải xác nhận bằng thử nghiệm. Do đó không được coi 200 là capacity được đảm bảo.
- Kết nối hiện reconnect sau khi server đóng; không thấy proactive rotation/make-before-break trước mốc 8 giờ. Chưa đưa ra khuyến nghị deploy tải lớn cho tới khi có kiểm thử negotiated cap, mất tick khi reconnect và resubscribe.

### 7.5 Bộ spike có thể chạy và đầu ra bắt buộc

1. **Trước khi gọi API:** lưu bản điều khoản/version của key và xin xác nhận bằng văn bản về downstream use; không đưa credential cá nhân lên môi trường public.
2. **EOD — TCBS/FHSC/VCI:** dùng cùng một panel mã HOSE/HNX/UPCOM gồm mã đang giao dịch, mã ngừng/hủy niêm yết và các ngày có corporate action. Lưu raw payload, ngày giao dịch, `received_at`, provider/version; báo cáo coverage, bản ghi trùng/thiếu, đơn vị giá/volume và sai khác adjusted/unadjusted. Không gộp “không có dữ liệu” thành số 0.
3. **Fundamentals — FHSC/VCI:** so sánh tối thiểu một doanh nghiệp ngân hàng, một công ty chứng khoán và một doanh nghiệp phi tài chính; lập mapping theo metric code, kỳ, ngày công bố và nullability. Từ chối dùng dữ liệu cho backtest nếu không xác định được thời điểm dữ liệu trở nên khả dụng.
4. **Realtime — DNSE/TCBS:** ghi thời gian client nhận, sequence/timestamp nguồn nếu có, số lần reconnect, thời gian hồi phục, khoảng mất tick và độ đầy đủ snapshot. Với DNSE thử ngưỡng server trả về và lỗi cap; với TCBS thử auth text, heartbeat, snapshot sau reconnect và hết JWT.
5. **Quyết định:** chỉ chọn provider sau khi có artifact gồm payload mẫu đã khử bí mật, kết quả chất lượng, giới hạn đo được theo key, chi phí/quyền bằng văn bản và danh sách lỗi chưa giải quyết. Tài liệu API trả HTTP 200 không được tính là kiểm chứng SLA.

Nguồn đã đối chiếu bổ sung: [TCBS workflow](https://developers.tcbs.com.vn/docs/v1.0.0/workflow/), [TCBS hạn dùng API Key](https://developers.tcbs.com.vn/docs/v1.0.0/auth/apikey-info/), [gia hạn API Key](https://developers.tcbs.com.vn/docs/v1.0.0/auth/apikey-extend/), [TCBS OHLCV dài hạn](https://developers.tcbs.com.vn/docs/v1.0.0/stock/bars-long-term/), [TCBS WebSocket bảng giá](https://developers.tcbs.com.vn/docs/v1.0.0/stock/ws-price-board/), [FHSC rate limits](https://developers.fhsc.com.vn/rate-limits.md), [FHSC lịch sử tự doanh](https://developers.fhsc.com.vn/api-reference/bang-gia-thi-truong/lich-su-giao-dich-tu-doanh.md), [FHSC phân tích tài chính theo kỳ](https://developers.fhsc.com.vn/api-reference/phan-tich-co-ban/phan-tich-tai-chinh-doanh-nghiep-theo-ky), [FiinGroup Datafeed](https://fiingroup.vn/vi/giai-phap-du-lieu-chung-khoan-api-datafeed-microsite.html) và [FiinGroup HOSE Stock V2 schema](https://datafeed.fiingroup.vn/api-giao-dich/co-phieu/co-phieu/hose-stock-v2.md).
