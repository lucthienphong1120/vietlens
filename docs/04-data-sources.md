# 04 · Nguồn dữ liệu & Lịch thu thập

> ⚠️ Tình trạng của các API free ở Việt Nam **thay đổi theo tháng**. Bảng dưới là đánh giá thiết kế. Mỗi nguồn phải qua bước **xác minh (spike 1–2 ngày)** trước khi viết adapter thật: còn hoạt động không, giới hạn tốc độ, điều khoản sử dụng.

## 1. Ma trận nguồn

| Nguồn | Loại | Dữ liệu | Realtime | Độ ổn định | Rủi ro pháp lý / ToS | Vai trò đề xuất |
|---|---|---|---|---|---|---|
| **Vnstock** (Python lib) | Wrapper (VCI, KBS, MSN, FMarket). TCBS đã bị loại | OHLCV, BCTC (community chỉ **4 kỳ**), ratios, cổ đông, sự kiện, intraday | Không (polling) | **Thấp**: PyPI quarantine từ 2026-09-24, bản 5 đóng mã | **Rất cao**: license yêu cầu thoả thuận riêng với sản phẩm cấp dữ liệu cho bên thứ ba; có tiền sử ghi file vào cấu hình AI agent và gửi telemetry | **Không dùng làm dependency.** Mã 4.x chỉ dùng làm tài liệu tham khảo endpoint; adapter tự viết theo kiểu clean-room |
| **VCI / KBS** (API nội bộ web) | REST JSON không chính thức (GraphQL của VCI trả 403 từ 04/2026) | Giá, BCTC, company, news, events, khối ngoại | Gần realtime (polling) | Thấp–Trung bình: đổi endpoint không báo trước, **VCI chặn IP cloud** | **Cao**: không được cấp phép phân phối lại | Nguồn duy nhất (free) cho BCTC, company, news. Ngoài ra dùng làm fallback giá |
| **TCBS** | — | — | — | Đã siết: bắt đăng nhập từ 2024 | Cao | **Loại** |
| **DNSE LightSpeed API V2** | Chính thức, theo tài khoản CK, HMAC | Tick, top price (HOSE 3 mức, HNX/UPCOM 10 mức), OHLC 1m→1W, chỉ số, khối ngoại, secdef, sự kiện quyền | **Có**: WebSocket riêng (json/msgpack). **Không còn MQTT** (MQTT chỉ ở V1) | Tốt | **Cao**: cấm cung cấp cho bên thứ ba, kể cả dữ liệu đã xử lý, nếu chưa có văn bản chấp thuận của DNSE | **Primary realtime** khi đã có chấp thuận. Trước đó chỉ dùng nội bộ |
| **SSI FastConnect V3** | Chính thức, cần đăng ký (apiKey/apiSecret). **V2 tắt sau 30/06/2027** | ohlc daily (từ khi niêm yết), intraday (1 năm), securitiesSummary, index, masterdata, corporateActions; V2 có `ClosePriceAdjusted` | **Có**: WebSocket `stream.ssi.com.vn` | Tốt | **Cao**: dữ liệu chỉ phục vụ giao dịch của chính chủ, cấm cung cấp cho bên thứ ba. Phải xin thoả thuận B2B | Secondary realtime + EOD/corporate actions chính thức khi đã có B2B. Trước đó chỉ dùng nội bộ (đối soát) |
| **HOSE / HNX / VSD** | Website công bố thông tin | CBTT, sự kiện quyền, danh sách niêm yết | — | Tốt (HTML) | Thấp (thông tin công khai) | Corporate actions, danh sách mã, đối soát |
| **CafeF / Vietstock / NDH** | RSS + HTML | Tin tức, CBTT, lịch sự kiện | ~phút | Trung bình | Trung bình: chỉ lưu tiêu đề, tóm tắt và link, **không tái bản toàn văn** | Tin tức F-60 |
| **SBV / GSO** | HTML/PDF/Excel | Tỷ giá, lãi suất liên NH, CPI, GDP, tín dụng | — | Trung bình | Thấp | Vĩ mô F-61 |
| **FiinGroup / Vietstock Data Feed / StoxPlus** | Trả phí, có hợp đồng | Đầy đủ, chuẩn, có cấp phép | Có | Rất tốt | **Thấp**: có giấy phép | **Đích đến dài hạn** khi có doanh thu |
| **Data vendor license từ HOSE/HNX** | Hợp đồng với Sở | Realtime chính thức | Có | Rất tốt | Hợp pháp để phân phối lại | Bắt buộc nếu bán realtime ở quy mô lớn |

**Chiến lược thực tế** (cập nhật 2026-11-07 theo nghiên cứu ở [`08-api-providers.md`](08-api-providers.md)):

| Giai đoạn | Nguồn | Điều kiện |
|---|---|---|
| **Dev / nội bộ** | DNSE V2 WebSocket (realtime) · SSI V3 REST (EOD, giá điều chỉnh, sự kiện quyền) · adapter VCI/KBS clean-room (BCTC, company, news) | Dùng tài khoản của công ty. Dữ liệu không ra ngoài team |
| **MVP public** | Như trên | ⚠️ **Phải có trước** một trong hai: (a) văn bản chấp thuận của DNSE và/hoặc thoả thuận B2B với SSI; (b) hợp đồng data vendor (FiinGroup / Vietstock / StoxPlus) hoặc license HOSE/HNX. Chưa có thì chỉ chạy private beta hoặc dữ liệu demo |
| **Thương mại** | Data vendor trả phí làm primary | DNSE/SSI/VCI/KBS lùi về vai trò fallback/đối soát, trong phạm vi hợp đồng cho phép |

Kiến trúc ACL + Adapter ở `03-data-gateway.md` là để **đổi nguồn mà không phải sửa lõi**.

### 1.1 Ràng buộc vận hành của từng nguồn

- **DNSE:**
  - Tối đa 10 kết nối WS mỗi user; mỗi kết nối 100–200 stream (tài liệu mâu thuẫn, cần spike).
  - Mỗi kết nối sống tối đa 8 giờ (close 1008). Server ping mỗi 3 phút. Close 1013 nghĩa là client đọc chậm.
  - REST có quota theo giờ và theo ngày cho từng endpoint, ví dụ `/price/ohlc` 50k/giờ, 100k/ngày. Vượt rate trả 429; vượt quota ngày trả 403 `OA-401`.
  - Header `Date` chỉ được lệch ±1 phút, nên server phải đồng bộ NTP.
  - Sandbox không có market data.
- **SSI V3:**
  - Không công bố rate limit; đọc từ header `X-RATELIMIT-*`.
  - Mỗi request `corporateActions` chỉ lấy được tối đa 5 ngày.
  - Key hết hạn sau 1 năm, và **bị tạm ngưng nếu 90 ngày không kết nối**, nên cần job keep-alive.
  - V2 bắt whitelist IP cố định; chưa rõ V3 có yêu cầu này không.
- **VCI/KBS:**
  - Không có SLA và không công bố rate limit; tự giới hạn ≤ 1 request/giây mỗi nguồn.
  - VCI cần header `Referer`/`Origin`, riêng BCTC còn cần cookie từ `/priceboard`.
  - Có thể bị chặn nếu gọi từ IP cloud, nên cần egress IP cố định (VPS hoặc proxy dân dụng hợp lệ) và kiểm thử trước.

### 1.2 Nguồn MVP đang chạy (WS-A, kiểm thật 08/11/2026)

| Dữ liệu | Nguồn thực tế | Ghi chú |
|---|---|---|
| Danh sách mã, ICB, VN30 | VCI `getAll`, iq `search-bar`, `icb-codes`, `getByGroup` | 1.516 mã HOSE/HNX/UPCOM |
| EOD 10 năm (cổ phiếu + 5 chỉ số) | VCI `gap-chart` | Giá đã điều chỉnh; giá trị GD trước ~04/2025 của VCI không khớp giá × KL → để NULL |
| Khối ngoại ngày | VCI iq `price-history` | **Tự doanh: chưa có nguồn miễn phí** (`prop_net_val` NULL) |
| BCTC, chỉ số tài chính | VCI iq `financial-statement`, `statistics-financial` | ~35 quý, có `publicDate` (point-in-time) |
| Hồ sơ, cổ đông, sự kiện quyền | VCI iq `company`, `shareholder`, `events` | |
| Tin tức | RSS CafeF, Vietstock, VnEconomy | Chỉ tiêu đề, sapo, link |
| Vĩ mô | Vietcombank (USD/VND hằng ngày), SBV (tỷ giá trung tâm, chỉ ngày hiện tại), World Bank (CPI, GDP, tín dụng/GDP theo năm) | **Thiếu**: lãi suất liên ngân hàng và lãi suất điều hành (`dttktt.sbv.gov.vn` timeout), CPI tháng (GSO lỗi chứng chỉ TLS) |
| Lịch giao dịch | DNSE `/market/working-dates` (tương lai) + phiên VNINDEX (quá khứ) | |

Tự giới hạn ≤ 1 request/giây **mỗi host** (VCI `trading` và `iq` là hai host riêng).

## 2. Lịch thu thập (giờ Việt Nam, chỉ chạy ngày giao dịch)

| Giờ | Job | Nguồn | Ghi chú |
|---|---|---|---|
| 02:00–04:30 | `eod_bars_full` (incremental −3 ngày), `corporate_actions`, `adjust_prices` | SSI V3 / KBS / VCI | Rải 1.600 mã theo cửa sổ. VCI/KBS ≤ 1 req/s; SSI theo header `X-RATELIMIT-*`. SSI daily OHLC lấy được từ khi niêm yết |
| 03:00 | `financials` (chỉ mã có BCTC mới, theo lịch công bố) | KBS / VCI (adapter tự viết) | Mùa BCTC (20/1, 20/4, 20/7, 20/10 ±): tăng tần suất |
| 04:30 | `reconcile_close` | 2 nguồn | Ghi `data_quality_issues` |
| 05:00 | `analytics_nightly`: indicators → 6 scores → RRG → regime → plans → backtest stats | DB | polars, < 10 phút |
| 06:00 | SLA check: ETL xong chưa? | | Cảnh báo nếu chưa |
| 07:30 | Sinh Market Brief (bản nháp) → analyst duyệt → gửi email/Telegram 08:15 | DB + LLM batch | |
| 08:30 | Pre-warm cache, nạp state cho alerter (pivot, SL, vol TB20) | DB | |
| 08:45–15:00 | `ingest-rt` stream (DNSE WS, xoay kết nối trước mốc 8 giờ); `radar_intraday` mỗi 60s (Max) / 15 phút (Pro) | DNSE V2 / SSI V3 | Ngừng ngoài giờ |
| Mỗi 2–5 phút | `news_crawl` RSS → dedupe (URL + simhash) → gắn mã → sentiment | CafeF/Vietstock/CBTT | 24/7 |
| 15:05 | `eod_snapshot` từ stream (close tạm) → analytics nhanh → Radar EOD cho Free | ingest-rt | Ghi đè bằng dữ liệu chính thức lúc 02:00 |
| 15:30 | `flows_daily` khối ngoại/tự doanh | VCI/SSI | Tự doanh thường công bố muộn → chạy lại 18:00 |
| 09:00 (hằng ngày) | `macro_scrape` | SBV/GSO | GSO: theo lịch công bố đầu tháng |
| Mỗi 10 phút | `schema_canary` mỗi adapter | Tất cả | Phát hiện schema drift |
| Hằng tuần | `provider_keepalive` | SSI | Gọi nhẹ 1 request để key không bị tạm ngưng sau 90 ngày. Nhắc gia hạn key trước 14 ngày |

## 3. Quy tắc "lịch sự" với nguồn free

1. **Không bao giờ để request của user đi thẳng ra nguồn free.** Mọi request đều qua cache/DB. Nếu cache miss trên dữ liệu EOD thì trả dữ liệu DB, không fetch live.
2. Một IP egress cố định, User-Agent rõ ràng, tôn trọng `robots.txt` và `Retry-After`.
3. Dùng endpoint batch (nhiều mã/1 request) bất cứ khi nào có.
4. Theo dõi `requests/day/provider` trên dashboard và đặt **quota cứng** trong rate limiter.
5. Dữ liệu tin tức: lưu tiêu đề, sapo ngắn, URL và thời gian, kèm phân tích của mình. Dẫn link về bài gốc.
