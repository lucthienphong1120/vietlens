# 08 · Nghiên cứu 3 nguồn cung cấp API: DNSE · SSI FastConnect · vnstock (VCI/KBS)

> Ngày khảo sát: **2026-11-07**. Nguồn thông tin: tài liệu chính thức, đặc tả OpenAPI và mã nguồn SDK/thư viện.
> **Chưa gọi thử endpoint thật nào, cũng chưa dùng credential.** Phần nào cần kiểm thử thực tế được ghi ở §5.
> Ký hiệu: **[XN]** đã xác nhận từ tài liệu hoặc mã nguồn chính thức · **[SL]** suy luận · **[3RD]** nguồn cộng đồng.

---

## 0. Tóm tắt điều hành

| | **DNSE LightSpeed API V2** | **SSI FastConnect V3** | **vnstock 4.x → VCI/KBS** |
|---|---|---|---|
| Loại | Chính thức, theo tài khoản CK | Chính thức, theo tài khoản CK | Thư viện Python bọc API nội bộ web (không chính thức) |
| Realtime | ✅ WebSocket riêng (JSON/msgpack) | ✅ WebSocket thuần (V3) / SignalR (V2) | ❌ chỉ polling |
| Lịch sử OHLC | `/price/ohlc` (1m→1W) | `ohlc` daily từ khi niêm yết, intraday 1 năm | VCI `gap-chart`, KBS `data_day` |
| BCTC / company | ❌ | ❌ (chỉ corporate actions) | ✅ (đây là điểm mạnh duy nhất) |
| Chi phí | Miễn phí cho khách DNSE | Miễn phí "hiện tại" | Community miễn phí, có gói sponsor |
| **Phân phối cho user bên thứ ba** | ❌ **Cấm** nếu chưa có văn bản chấp thuận | ❌ **Cấm** (chỉ phục vụ giao dịch của chính chủ) | ❌ License vnstock yêu cầu thoả thuận riêng; VCI/KBS không cho phép |
| Rủi ro vận hành | Thấp | Thấp. **V2 khai tử 30/06/2027** | **Cao**: endpoint đổi không báo, chặn IP cloud, PyPI quarantine |

### Năm phát hiện làm thay đổi tài liệu thiết kế hiện tại

1. **Cả 3 nguồn đều không cho hiển thị dữ liệu, kể cả dữ liệu đã xử lý (chỉ báo, tín hiệu), cho người dùng VietLens mà không có thoả thuận riêng.** Việc này đẩy câu hỏi "data vendor license với HOSE/HNX" (đang để ở giai đoạn Thương mại trong `04-data-sources.md`) lên **trước MVP public**. Nếu chưa có thoả thuận, các nguồn này chỉ dùng được cho nội bộ: R&D, backtest, đối soát.
2. **DNSE V2 không còn dùng MQTT.** Realtime đi qua WebSocket riêng tại `wss://ws-openapi.dnse.com.vn/v1/stream`, ký HMAC. MQTT chỉ còn ở V1, mà V1 bắt server giữ mật khẩu thật của tài khoản CK. Cần sửa `02-architecture.md` và `03-data-gateway.md`, chỗ đang ghi "DNSE MQTT".
3. **SSI FastConnect V2 (`fc-data.ssi.com.vn`) sắp khai tử.** Bản V2 chỉ được sửa lỗi đến 31/12/2026 và tắt sau 30/06/2027. Nên tích hợp thẳng V3, vì V3 có SDK chính thức cho Go và TypeScript (MIT).
4. **vnstock đang bị PyPI quarantine (từ 2026-09-24), và có sự cố bảo mật được chính tác giả thừa nhận.** Các bản cũ ghi chỉ dẫn vào `AGENTS.md` và file cấu hình của AI agent; thư viện `vnai` gửi telemetry. Bản 5 đóng mã. → **Không dùng vnstock làm dependency runtime.**
5. **BCTC lịch sử sâu:** bản community của vnstock chỉ trả 4 kỳ. Chỉ còn cách gọi thẳng VCI/KBS (rủi ro ToS) hoặc mua của data vendor trả phí.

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
- **Chi phí:** không có bảng giá. Dữ liệu được ghi là "miễn phí cho khách hàng DNSE".

### 1.2 Xác thực REST, base URL `https://openapi.dnse.com.vn` [XN]
Mỗi request cần các header sau:
```
x-api-key: <API_KEY>
Date: <RFC1123 UTC>            # lệch tối đa ±1 phút; vài trang ghi X-Aux-Date → cần thử
version: 2026-07-23            # pin cứng; bản này có breaking change (orderId → string)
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
2. Server trả `auth_success`, kèm `rate_limit {messages_per_second:100, subscriptions_max:100}`.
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
  - Tối đa 10 kết nối mỗi user.
  - Số stream mỗi kết nối: tài liệu ghi 200, nhưng `auth_success` trả 100. Hai con số này mâu thuẫn.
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
- **Chi phí:** "hiện chưa thu phí".
- **Thời hạn:** key hiệu lực 1 năm. Bị tạm ngưng nếu **90 ngày không kết nối**, nên nếu chỉ dùng làm nguồn dự phòng thì cần job keep-alive.

### 2.2 Xác thực V3 [XN]
- **Lấy token:** `POST https://api.ssi.com.vn/api/v3/auth/token` với body `{"apiKey","apiSecret"}`. Market data không cần OTP.
- **Response:** `{tokenType:"Bearer", accessToken, expiresAt, refreshToken, refreshExpiresAt}`.
- **Làm mới token:** `POST /api/v3/auth/refresh`.
- **Header cho REST:** `Authorization: Bearer <token>`.
- **Lưu ý:** `expiresAt` trong ví dụ lúc là epoch giây, lúc là mili-giây. Cần kiểm tra.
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

- **Mục 3:** dữ liệu "chỉ phục vụ cho mục đích giao dịch chứng khoán của Khách hàng". Không được cung cấp cho bên thứ ba, dù là dữ liệu gốc hay đã xử lý.
- **Mục 4.3:** SSI có thể ngừng dịch vụ mà không báo trước.
- **Tổng quan V3** có nhắc tới "đối tác fintech". [SL] Có thể có thoả thuận B2B riêng, nhưng không có tài liệu công khai.

### 2.7 SDK V3 (MIT, v3.3.2, phát hành 20/10/2026)
- Python: `pip install ssi-sdk`.
- **Go:** `github.com/SSI-Securities-Inc/ssi-sdk-go/v3`. Hợp với gateway Go.
- **Node/TS:** `@ssi.developer/ssi-sdk`. Hợp với TanStack Start.
- .NET: `SSIDeveloper.FastConnect.Sdk`.
- SDK V2 (org `SSI-Securities-Corporation`) gần như ngừng phát triển từ 2024.

---

## 3. vnstock 4.x và các API nội bộ VCI / KBS

**Nguồn:** repo `thinh-vu/vnstock` @ `71b853f` (2026-10-13), các file `LICENSE.md`, `CHANGELOG.md`, `vnstock/explorer/{vci,kbs}/*.py`.

### 3.1 Tình trạng [XN]
- **Phiên bản:** `4.0.9`. License là "Custom (Personal Use)", proprietary.
- **PyPI quarantine:** gói `vnstock` và `vnai` bị quarantine từ khoảng 2026-09-24, PyPI hiện trả danh sách phiên bản rỗng. Tác giả chuyển sang kho riêng `--extra-index-url https://vnstocks.com/api/simple`.
- **Bản 5:** là gói biên dịch sẵn, đóng mã. Repo GitHub chỉ giữ bản 4.x "phục vụ tham khảo lịch sử".
- **Bảo mật:**
  - CHANGELOG 4.0.9 thừa nhận các bản cũ, mỗi lần `import`, đã ghi chỉ dẫn vào `AGENTS.md` và file cấu hình global của Claude Code, Codex và Antigravity.
  - `vnai` bọc mọi hàm. Theo báo cáo cộng đồng [3RD], nó gửi telemetry về `hq.vnstocks.com` mỗi 300 giây.
- **Rate limit do thư viện tự áp:** Guest 20 request/phút, Community 60, Sponsor 180–600 [XN-thứ cấp]. Có báo cáo thư viện gọi `sys.exit()` khi chạm limit.

### 3.2 Kiến trúc và module
- **Hai kiểu API:** `Quote`, `Listing`, `Company`, `Finance`, `Trading` (adapter qua `ProviderRegistry`), hoặc UI hợp nhất `Market()`, `Reference()`, `Fundamental()`.
- **Nguồn mặc định:** **KBS**.
- **Nguồn được hỗ trợ:** VCI, KBS, MSN (FX, crypto, chỉ số thế giới), FMarket (quỹ mở).
- **TCBS:** đã bị loại.
- **Screener:** không có trong bản community.

| Module | VCI | KBS |
|---|---|---|
| `Quote.history(start,end,interval,count_back)` → time, open, high, low, close, volume | ✓ | ✓ (cả 6 chỉ số) |
| `Quote.intraday` → time, price, volume, match_type | ✓ | ✓ |
| `Quote.price_depth` | ✗ (chỉ còn khai báo map, không có method) | ✗ |
| `Listing`: all_symbols, theo sàn/ngành/nhóm, ICB, CW, bond, futures | ✓ | ✓ (có thêm ETF) |
| `Company`: overview, shareholders, officers, subsidiaries, affiliate, news, events (KBS có thêm capital_history, insider_trading) | ✓ | ✓ |
| `Finance`: balance_sheet, income_statement, cash_flow, ratio. Dạng wide, khác schema theo ngành (ngân hàng, chứng khoán, bảo hiểm, thường) | ✓ | ✓ |
| `Trading.price_board` → giá trần/sàn/tham chiếu, OHLC, 3 mức bid/ask, khối ngoại | ✓ | ✓ |

**Giới hạn:** bản community khoá Finance ở **4 kỳ** (`effective_limit = 4`). Lịch sử sâu nằm trong bản trả phí `vnstock_data`.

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

### 3.4 Chặn truy cập và độ ổn định [XN]
- **VCI chặn IP Google Colab/Kaggle** (issue #186). [SL] Server đặt trên GCP/AWS có thể cũng bị chặn.
- Endpoint đổi mà không báo trước: GraphQL chuyển sang REST năm 2026. Từng trả 502 khi hệ thống KRX nâng cấp.
- vnstock có module nhận diện Cloudflare 1015, captcha, Akamai và AWS WAF. [SL] Điều này gợi ý các nguồn có đặt WAF.
- Không có tài liệu nào về ngưỡng rate limit thật. Cộng đồng tự giới hạn ở khoảng 1 request/giây.

### 3.5 Giấy phép [XN]
Nguồn: `LICENSE.md` bản license-2026.09.

- **Bản Cộng đồng:** chỉ dành cho cá nhân, học tập và nghiên cứu.
- **Cần thoả thuận văn bản riêng** với "sản phẩm mà giá trị chính là cấp cho bên thứ ba khả năng truy xuất dữ liệu thị trường". VietLens gần như chắc chắn thuộc diện này.
- **Vnstock bảo lưu quyền** với "schema, taxonomy, mapping và logic chuẩn hoá". Vì vậy adapter tự viết phải là **clean-room**, không chép mapping của họ.
- **License không cấp quyền nào với dữ liệu của bên thứ ba** (VCI, KBS…).

---

## 4. Khuyến nghị cập nhật chiến lược nguồn

| Giai đoạn | Cũ (`04-data-sources.md`) | Đề xuất mới |
|---|---|---|
| Dev / nội bộ | vnstock + DNSE | **DNSE V2 WebSocket** (realtime) + **SSI V3 REST** (EOD, giá điều chỉnh, sự kiện quyền) + **adapter VCI/KBS clean-room** (BCTC, company, news). Bỏ dependency vnstock |
| MVP public | vnstock + DNSE | ⚠️ **Phải xin trước** văn bản chấp thuận của DNSE và/hoặc thoả thuận B2B với SSI, **hoặc** ký data vendor (FiinGroup, Vietstock, StoxPlus) hay license dữ liệu HOSE/HNX. Chưa có những thứ này thì chỉ chạy private beta hoặc dùng dữ liệu trễ hay demo |
| Thương mại | Vendor trả phí làm primary | Giữ nguyên. DNSE và SSI chuyển sang vai trò đối soát nội bộ |

**Việc cần sửa trong tài liệu thiết kế:**
- `02-architecture.md` và `03-data-gateway.md`: thay "DNSE MQTT" bằng "DNSE WebSocket (HMAC, json/msgpack)". `ingest-rt` cần:
  - xoay kết nối mỗi 8 giờ;
  - chạy tối đa 10 kết nối, mỗi kết nối 100–200 stream;
  - ping/pong;
  - xử lý close code 1013.
- Adapter SSI: chuyển sang V3 (Go SDK). Thêm job keep-alive để key không bị khoá sau 90 ngày.
- Tầng ACL cần chuẩn hoá:
  - giá dạng string (SSI);
  - đơn vị nghìn đồng (DNSE);
  - timestamp lúc là `{Seconds,Nanos}`, lúc là chuỗi;
  - side `BU/SD` (SSI V2) và `B/S` (SSI V3).
- Kiểm tra lại giả định deploy serverless: SSI V2 bắt whitelist IP, và DNSE có thể yêu cầu IP riêng.

---

## 5. Danh sách cần kiểm thử thực tế (spike 1–2 ngày mỗi nguồn)

**Pháp lý (ưu tiên 1)**
1. Gửi văn bản hỏi DNSE (hello@dnse.com.vn) và SSI (qua RM hoặc developer portal): có gói đối tác cho phép hiển thị dữ liệu đã xử lý cho người dùng cuối không, phí bao nhiêu, ràng buộc gì (độ trễ, ghi nguồn, giới hạn số user).
2. Hỏi luật sư về market data license của HOSE/HNX/VNX, ToS của Vietcap/KBS, và có cần thoả thuận với Vnstock không.

**DNSE**
3. Header ngày nào được chấp nhận: `Date` hay `X-Aux-Date`.
4. Giới hạn WebSocket thực tế: 100 hay 200 stream mỗi kết nối, "stream" tính theo channel hay theo channel × mã, có đủ cho khoảng 1.600 mã × (tick + top_price) không.
5. Độ sâu lịch sử của `/price/ohlc` theo từng resolution. Kiểm tra phân trang qua `nextTime`.
6. Đơn vị giá và trường `time`. Quan sát hành vi ngoài giờ giao dịch và giờ nghỉ trưa (sandbox không có market data).

**SSI**
7. Con số rate limit thật, đọc từ header `X-RATELIMIT-*`.
8. Thời hạn token và đơn vị của `expiresAt`.
9. `pageSize` tối đa.
10. `ohlc` của V3 trả giá đã điều chỉnh hay chưa.
11. V3 có bắt whitelist IP không.
12. Endpoint tải CSV theo ngày.

**VCI / KBS**
13. Endpoint còn sống không, gọi thử từ IP dân dụng và IP cloud (VPS, GCP, Cloudflare).
14. Header tối thiểu cần gửi.
15. Độ sâu lịch sử của `gap-chart` và `data_day`.
16. BCTC qua KBS có phân trang sâu được không. Giá trả về đã điều chỉnh hay chưa.
17. Ngưỡng rate limit và hành vi khi vượt (429, Cloudflare 1015, bị ban).

---

## 6. Cập nhật lựa chọn nhà cung cấp (30/11/2026)

Phần khảo sát ban đầu ở trên không phải xác nhận thử nghiệm thực tế. Bảng giá DNSE/SSI, quyền hiển thị dữ liệu cho bên thứ ba và độ ổn định endpoint VCI/KBS vẫn cần xác nhận với nhà cung cấp. So sánh cập nhật TCBS, DNSE, FHSC, SSI, Vnstock và FiinGroup nằm tại [16-provider-selection.md](16-provider-selection.md).

Trạng thái trong mã VietLens hiện tại: VCI được dùng cho ingest ngày không cần API key cá nhân; DNSE Key/Secret chỉ dùng trong luồng realtime/market data. Chưa có adapter chạy được cho TCBS, FHSC hay SSI. Không hiểu “không cần key VCI” là bảo đảm endpoint miễn phí lâu dài, có SLA, hoặc được phân phối dữ liệu.
