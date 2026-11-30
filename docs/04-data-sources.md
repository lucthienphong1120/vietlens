# 04 · Nguồn dữ liệu & Lịch thu thập

> Rà soát tài liệu công khai: **30/11/2026**. “Có tài liệu”, “có API key miễn phí” và “được quyền phân phối dữ liệu” là các điều kiện khác nhau. Chưa có kiểm thử live bằng credential cho các nguồn trong lần cập nhật này; chi tiết, nguồn dẫn và checklist nằm ở [16-provider-selection.md](16-provider-selection.md).

## 1. Ma trận nguồn

| Nguồn | Loại | Dữ liệu | Realtime | Độ ổn định | Rủi ro pháp lý / ToS | Vai trò đề xuất |
|---|---|---|---|---|---|---|
| **Hệ sinh thái Vnstock** (`thinh-vu/vnstock` là kho lịch sử; mã hiện hành ở `vnstock-hq`) | Phần mềm kết nối tới nguồn bằng key/tài khoản người dùng; không phải data API host | Tùy phiên bản và nguồn; xác minh trong tài liệu V6 hiện hành | Tùy nguồn; không phải Vnstock cung cấp realtime | Phụ thuộc phiên bản, nguồn và key; license hiện hành cần đọc | License phần mềm riêng; không cấp quyền dữ liệu bên thứ ba. Quyền thương mại/sản phẩm truy xuất có điều kiện | **Không phải runtime provider VietLens.** README kho `thinh-vu/vnstock` ghi đây là kho lịch sử, không dùng để cài phiên bản hiện hành |
| **VCI / KBS** (API web) | REST JSON không chính thức; chưa xác nhận API product terms | Giá, BCTC, company, news, events, khối ngoại theo endpoint đã khảo sát | Polling; không cam kết realtime | Không SLA/quota chính thức được xác nhận; endpoint/schema có thể đổi | Quyền lưu trữ, hiển thị, phân phối cần xác minh với nguồn; không suy ra quyền từ việc không cần key | **VCI đang được gọi** trong Python ingest; KBS chưa thấy adapter trong runtime |
| **TCBS iFlash Open API** | Tài liệu nói đăng ký API key miễn phí; JWT đổi bằng API key + iOTP, tối đa 8 giờ; API key có expiry/extend riêng | OHLCV daily/weekly/monthly, intraday và WebSocket bảng giá | **Có**: WebSocket market data theo tài liệu | Quota/SLA, expiry key và chất lượng cần spike; không suy ra miễn phí vĩnh viễn | Quyền phân phối dữ liệu cho user cuối chưa xác minh | Ứng viên spike cho EOD/realtime cá nhân; **chưa tích hợp** |
| **DNSE LightSpeed API** | API Key/Secret, REST HMAC; Trading Token chỉ cho luồng đặt lệnh, không cần cho market-data auth | Tick, top price, OHLC, chỉ số, foreign và secdef theo docs | **Có**: WebSocket JSON/msgpack; MQTT chỉ là luồng V1 cũ | Tài liệu: tối đa 10 kết nối × 200 streams; fixture repo có negotiated 100; pool nay áp dụng cap thương lượng, còn live-capacity cần kiểm chứng. Reconnect sau close, chưa xoay chủ động | DNSE yêu cầu chấp thuận bằng văn bản và thủ tục liên quan khi phân phối, kể cả dữ liệu đã xử lý | **Có `ingest-rt` riêng**, không đồng nghĩa generic Gateway adapter hoàn tất; cần xác minh capacity và phí |
| **SSI FastConnect V3** | Cần đăng ký và key; access/refresh token; số rate limit không được công bố trong docs đã rà soát | Daily OHLC từ khi niêm yết, intraday 1 năm, corporate actions và WebSocket | **Có** theo tài liệu V3 | Key 1 năm; điều khoản nói tạm dừng sau 90 ngày không có kết nối; xác nhận scope key và rate limit | Điều khoản FastConnect API Trading hạn chế dữ liệu bên thứ ba; applicability cho key chỉ đọc cần xác nhận | Ứng viên đối chiếu/EOD sau khi có scope rõ; **chưa tích hợp** |
| **FHSC Open API** | Hạng Free/Pro/Enterprise; quota và giá từng tier không công khai trong docs đã xem; market GET dùng API key | Quote/OHLCV, financial-analysis metrics theo kỳ, sự kiện và lịch sử tự doanh (tối đa 5 năm, không phân trang theo docs) | REST quote; không thấy WebSocket trong các trang đã kiểm tra | OpenAPI đánh dấu `0.2.0-preview.3`; chưa đo uptime/data quality/coverage | Quyền lưu và phân phối cho user cuối chưa xác minh | Ứng viên spike mạnh cho fundamentals; **chưa tích hợp** |
| **CafeF / Vietstock / NDH** | RSS + HTML | Tin tức, CBTT, lịch sự kiện | ~phút | Trung bình | Trung bình: chỉ lưu tiêu đề, tóm tắt và link, **không tái bản toàn văn** | Tin tức F-60 |
| **SBV / GSO** | HTML/PDF/Excel | Tỷ giá, lãi suất liên NH, CPI, GDP, tín dụng | — | Trung bình | Thấp | Vĩ mô F-61 |
| **FiinGroup Datafeed** | API Datafeed theo tư vấn/báo giá; chưa có price sheet công khai trong nguồn đã xem | Schema công bố EOD, adjusted price, foreign/self-trading, financial, event/news và index | Tùy hợp đồng/độ trễ | Cần hỏi SLA, lịch sử, quota và hỗ trợ | Trang marketing không thay hợp đồng quyền hiển thị/redistribution | **Ưu tiên xin báo giá** nếu xây sản phẩm nhiều người dùng; chưa có hợp đồng/license trong repo |
| **HOSE / HNX / VSD** | Dữ liệu và điều kiện dùng phụ thuộc dịch vụ/thoả thuận cụ thể | CBTT, danh mục, sự kiện và market-data theo quyền được cấp | Theo dịch vụ | Không đánh đồng trang thông tin công khai với datafeed SLA | Xác minh license từng loại dữ liệu | Đối chiếu/đăng ký license nếu cần dùng dữ liệu Sở trong sản phẩm |

**Chiến lược đề xuất** (rà soát tài liệu ngày 30/11/2026; không đồng nghĩa mọi adapter đã chạy):

| Giai đoạn | Nguồn | Điều kiện |
|---|---|---|
| **Dev / nội bộ** | VCI ingest hiện có; DNSE `ingest-rt` riêng nếu có key; spike TCBS/FHSC khi cần | Tài khoản/điều khoản nguồn áp dụng; tách credential khỏi browser. Chưa tích hợp SSI/KBS/TCBS/FHSC |
| **Public / nhiều người dùng** | Chưa chọn nguồn | Trước khi phát dữ liệu cần văn bản cho đúng sản phẩm, downstream users, dữ liệu thô/đã xử lý, lưu trữ, attribution, độ trễ và quota. Có tài khoản/API key chưa chứng minh quyền phân phối |
| **Thương mại** | Datafeed/vendor theo hợp đồng làm primary | FiinGroup là ứng viên để xin đề xuất; lựa chọn theo rights, SLA, coverage, history, support và tổng chi phí. Chỉ giữ nguồn khác nếu hợp đồng cho phép |

Kiến trúc ACL + Adapter ở `03-data-gateway.md` là để **đổi nguồn mà không phải sửa lõi**.

### 1.1 Ràng buộc vận hành của từng nguồn

Các con số dưới đây là từ tài liệu hoặc cấu hình hiện tại, không phải phép đo SLA. Lưu ý tách quota tài liệu, phản hồi server và cấu hình client.

- **DNSE:**
  - Tài liệu ghi tối đa 10 kết nối WS/user và 200 streams/connection; fixture `auth_success` của VietLens ghi `subscriptions_max=100`. Pool mặc định 200 và nay giảm capacity theo negotiated cap.
  - Mỗi kết nối sống tối đa 8 giờ; server ping mỗi 3 phút. Close 1013 nghĩa là client đọc chậm; code hiện reconnect sau khi đóng, chưa xoay trước thời điểm hết hạn.
  - REST có quota theo giờ và theo ngày cho từng endpoint, ví dụ `/price/ohlc` 50k/giờ, 100k/ngày. Vượt rate trả 429; vượt quota ngày trả 403 `OA-401`.
  - Header `Date` chỉ được lệch ±1 phút, nên server phải đồng bộ NTP.
  - Sandbox không có market data.
- **SSI V3:**
  - Không công bố rate limit; đọc từ header `X-RATELIMIT-*`.
  - Mỗi request `corporateActions` chỉ lấy được tối đa 5 ngày.
  - Điều khoản FastConnect ghi thời hạn mặc định một năm và tạm dừng sau 90 ngày không có kết nối/giao dịch; scope của dữ liệu-only key và chu kỳ keep-alive cần xác minh với SSI trước khi cấu hình.
  - V2 bắt whitelist IP cố định; chưa rõ V3 có yêu cầu này không.
- **TCBS:** Access JWT tối đa 8 giờ, lấy qua API key + iOTP; API key có expiry riêng. `apikey/info` trả `expireDate` ISO 8601 `+07:00`; gia hạn cần iOTP, tính từ thời điểm gia hạn và key đã hết hạn phải tạo mới. WebSocket dùng text protocol/heartbeat riêng, không phải JSON. Chưa có số rate limit public trong trang đã xem; chi tiết spike ở `08-api-providers.md` §7.
- **FHSC:** rate-limit theo key và tier Free/Pro/Enterprise, trả 429 và `X-RateLimit-Reset`; hạn mức cụ thể cần tra trong tài khoản/nhà cung cấp. Endpoint tự doanh tối đa 5 năm, không phân trang.
- **VCI/KBS:**
  - Không có SLA/rate limit chính thức được xác nhận; VietLens tự giới hạn request và ngắt host khi bị từ chối/timeout lặp lại.
  - Một lần bị 418 trong comment của client không đủ kết luận VCI chặn mọi IP cloud; không dùng proxy để né kiểm soát nguồn.

### 1.2 Snapshot ingest kiểm thử trước đây (WS-A, 08/11/2026; không phải kiểm thử mới)

Đây là snapshot lịch sử trong tài liệu dự án. Mã ingest hiện có client VCI tự viết; không thấy adapter KBS, SSI, TCBS, FHSC hoặc FiinGroup trong runtime. DNSE realtime nằm ở tiến trình Go riêng, còn DNSE generic provider vẫn là stub.

| Dữ liệu | Nguồn thực tế | Ghi chú |
|---|---|---|
| Danh sách mã, ICB, VN30 | VCI `getAll`, iq `search-bar`, `icb-codes`, `getByGroup` | 1.516 mã HOSE/HNX/UPCOM |
| EOD 10 năm (cổ phiếu + 5 chỉ số) | VCI `gap-chart` | Giá đã điều chỉnh; giá trị GD trước ~04/2025 của VCI không khớp giá × KL → để NULL |
| Khối ngoại ngày | VCI iq `price-history` | Chưa có nguồn tự doanh được tích hợp/kiểm thử live hiện nay. FHSC docs hiện mô tả proprietary history 5 năm, nhưng tier/quyền truy cập/chất lượng chưa xác minh |
| BCTC, chỉ số tài chính | VCI iq `financial-statement`, `statistics-financial` | ~35 quý, có `publicDate` (point-in-time) |
| Hồ sơ, cổ đông, sự kiện quyền | VCI iq `company`, `shareholder`, `events` | |
| Tin tức | RSS CafeF, Vietstock, VnEconomy | Chỉ tiêu đề, sapo, link |
| Vĩ mô | Vietcombank (USD/VND hằng ngày), SBV (tỷ giá trung tâm, chỉ ngày hiện tại), World Bank (CPI, GDP, tín dụng/GDP theo năm) | **Thiếu**: lãi suất liên ngân hàng và lãi suất điều hành (`dttktt.sbv.gov.vn` timeout), CPI tháng (GSO lỗi chứng chỉ TLS) |
| Lịch giao dịch | DNSE `/market/working-dates` (tương lai) + phiên VNINDEX (quá khứ) | |

Client hiện tự giới hạn request theo từng host (VCI `trading` và `iq` riêng); đây là giới hạn lịch sự nội bộ, không phải quota chính thức của VCI.

## 2. Lịch thu thập đề xuất (giờ Việt Nam; không phải mọi job đều đã được triển khai)

| Giờ | Job | Nguồn | Ghi chú |
|---|---|---|---|
| 02:00–04:30 | `eod_bars_full` (incremental −3 ngày), `corporate_actions`, `adjust_prices` | SSI V3 / KBS / VCI | Rải 1.600 mã theo cửa sổ. VCI/KBS ≤ 1 req/s; SSI theo header `X-RATELIMIT-*`. SSI daily OHLC lấy được từ khi niêm yết |
| 03:00 | `financials` (chỉ mã có BCTC mới, theo lịch công bố) | KBS / VCI (adapter tự viết) | Mùa BCTC (20/1, 20/4, 20/7, 20/10 ±): tăng tần suất |
| 04:30 | `reconcile_close` | 2 nguồn | Ghi `data_quality_issues` |
| 05:00 | `analytics_nightly`: indicators → 6 scores → RRG → regime → plans → backtest stats | DB | polars, < 10 phút |
| 06:00 | SLA check: ETL xong chưa? | | Cảnh báo nếu chưa |
| 07:30 | Sinh Market Brief (bản nháp) → analyst duyệt → gửi email/Telegram 08:15 | DB + LLM batch | |
| 08:30 | Pre-warm cache, nạp state cho alerter (pivot, SL, vol TB20) | DB | |
| 08:45–15:00 | `ingest-rt` stream (DNSE WS; reconnect sau khi server đóng connection); `radar_intraday` mỗi 60s (Max) / 15 phút (Pro) | DNSE V2 / SSI V3 | Lịch đề xuất; code chưa có proactive rotation trước 8 giờ |
| Mỗi 2–5 phút | `news_crawl` RSS → dedupe (URL + simhash) → gắn mã → sentiment | CafeF/Vietstock/CBTT | 24/7 |
| 15:05 | `eod_snapshot` từ stream (close tạm) → analytics nhanh → Radar EOD cho Free | ingest-rt | Ghi đè bằng dữ liệu chính thức lúc 02:00 |
| 15:30 | `flows_daily` khối ngoại/tự doanh | VCI/SSI | Tự doanh thường công bố muộn → chạy lại 18:00 |
| 09:00 (hằng ngày) | `macro_scrape` | SBV/GSO | GSO: theo lịch công bố đầu tháng |
| Mỗi 10 phút | `schema_canary` mỗi adapter | Tất cả | Phát hiện schema drift |
| Khi chọn SSI | `provider_keepalive` / expiry alert | SSI | Chỉ cấu hình sau khi xác nhận quy tắc key/scope với SSI; lưu hạn dùng, có cảnh báo và kiểm thử phục hồi |

## 3. Quy tắc "lịch sự" với nguồn free

1. **Không bao giờ để request của user đi thẳng ra nguồn free.** Mọi request đều qua cache/DB. Nếu cache miss trên dữ liệu EOD thì trả dữ liệu DB, không fetch live.
2. Một IP egress cố định, User-Agent rõ ràng, tôn trọng `robots.txt` và `Retry-After`.
3. Dùng endpoint batch (nhiều mã/1 request) bất cứ khi nào có.
4. Theo dõi `requests/day/provider` trên dashboard và đặt **quota cứng** trong rate limiter.
5. Dữ liệu tin tức: lưu tiêu đề, sapo ngắn, URL và thời gian, kèm phân tích của mình. Dẫn link về bài gốc.
