# 01 · Product Spec — VietLens

> Phiên bản: v0.2 · 07/11/2026 · Trạng thái: Draft để review
> Nguồn tham chiếu: UI `apps/web/` (TanStack Start, snapshot dữ liệu 05/11/2026). Màn nào đã có UI: [11-web-as-built.md](11-web-as-built.md) §2.
> v0.2: thêm nhóm **Trợ lý AI** (F-35 Hỏi AI, F-36 Agents; So sánh mã F-51 nằm cùng nhóm trên nav), thêm hạn mức tương ứng ở §4.2, ghi các chỗ UI đang lệch spec (§4.4).

## 1. Tầm nhìn

VietLens là **terminal phân tích chứng khoán Việt Nam theo phương pháp**: nhìn ra ngành nào đang vào sóng, mã nào trong ngành đó đang hình thành điểm mua, và giúp nhà đầu tư hành động có kỷ luật (vùng mua, dừng lỗ, tỷ trọng). Mọi kết luận đi kèm lý do để người dùng tự kiểm chứng.

**Một câu định vị:** *"Sóng ngành → Mã dẫn dắt → Điểm mua → Kỷ luật."*

**Không làm:**
- Không nhận lệnh, không giữ tiền, không khớp lệnh thật. Việc này cần giấy phép công ty chứng khoán.
- Không cam kết lợi nhuận và không "phím hàng" cá nhân hóa (xem §8 Pháp lý).

## 2. Người dùng mục tiêu

| Persona | Mô tả | Việc cần làm (JTBD) | Gói phù hợp |
|---|---|---|---|
| **P1 · F0 có phương pháp** | Mới đầu tư 0–2 năm, vốn 50–500 triệu, xem chứng khoán sau giờ làm | "Cho tôi biết thị trường đang thuận hay nghịch, ngành nào đáng chú ý, và giải thích vì sao" | Free → Pro |
| **P2 · Swing trader** | Giao dịch 2–20 phiên, theo dõi 30–100 mã, dùng TradingView/AmiBroker | "Quét toàn thị trường mỗi ngày, báo ngay khi mã chạm điểm mua, kèm kế hoạch R:R" | Pro → Max |
| **P3 · Nhà đầu tư bán chuyên** | Vốn 1–20 tỷ, quan tâm cả cơ bản lẫn dòng tiền khối ngoại và tự doanh | "Một nơi có đủ BCTC, định giá, dòng tiền và tin tức, đã được tổng hợp sẵn" | Max |
| **P4 · Môi giới / CLB đầu tư / quỹ nhỏ** | Đội 3–30 người, cần chia sẻ watchlist và báo cáo cho khách | "Workspace chung, xuất báo cáo, API" | Team |
| **P0 · Admin/Analyst nội bộ** | Đội VietLens | "Theo dõi sức khỏe nguồn dữ liệu, chỉnh tham số mô hình, viết bài nhận định" | Internal |

## 3. Bản đồ tính năng (Feature Map)

Ký hiệu mã tính năng `F-xx` dùng xuyên suốt tài liệu, roadmap và entitlement.

### 3.1 Public website (marketing, SEO)

| Mã | Tính năng | Mô tả |
|---|---|---|
| F-01 | Landing | Hero, vấn đề, cách hoạt động, bàn phân tích, sóng ngành, lợi thế, bảng giá, FAQ, liên hệ (đã có) |
| F-02 | Trang mã công khai `/ma/{SYMBOL}` | Bản SEO: giá EOD, ngành, tóm tắt 6 điểm số (làm mờ chi tiết), CTA đăng ký. Đây là nguồn traffic organic chính |
| F-03 | Trang ngành công khai `/nganh/{slug}` | Giai đoạn sóng của ngành, top mã (giới hạn), lịch sử |
| F-04 | Bản tin thị trường hằng ngày | Bài tổng hợp cuối phiên (tự sinh, analyst duyệt) → SEO + email |
| F-05 | Hướng dẫn / Học viện | "Cách dùng": phương pháp sóng ngành, đọc điểm hội tụ, quản trị rủi ro |
| F-06 | Bảng giá & thanh toán | So sánh gói, checkout VietQR/VNPay/MoMo, mã giảm giá |

### 3.2 Dashboard (sản phẩm lõi)

| Mã | Tính năng | Mô tả chi tiết |
|---|---|---|
| F-10 | **Tổng quan thị trường** | VNINDEX/VN30/HNX/UPCOM, độ rộng (tăng/giảm/tham chiếu), thanh khoản so với TB20, khối ngoại/tự doanh ròng, heatmap ngành, Market Brief tự động |
| F-11 | **Chế độ thị trường (Market Regime)** | Trạng thái: *Uptrend xác nhận / Uptrend chịu áp lực / Điều chỉnh / Downtrend*. Dựa trên MA, độ rộng, số ngày phân phối, follow-through day. Kèm **tỷ trọng cổ phiếu khuyến nghị (0–100%)** |
| F-12 | **Chiến lược chỉ số** | Kế hoạch phân bổ vốn theo regime: tỷ trọng tối đa, số vị thế, rủi ro mỗi lệnh (R), ngân sách rủi ro danh mục. Có thêm "playbook" theo regime (đã có bản tính, nâng cấp để đọc regime thật) |
| F-20 | **Sóng ngành** | Biểu đồ RRG (Relative Rotation Graph) theo ngành ICB cấp 2–3: 4 pha *Khởi sóng / Sóng mạnh / Cuối sóng / Ngoài sóng*, có đuôi quỹ đạo 4–12 tuần, điểm ngành 0–100, drilldown sang mã |
| F-21 | Dòng tiền ngành | Tỷ trọng thanh khoản ngành so với toàn thị trường, khối ngoại theo ngành, xu hướng 5/20 phiên |
| F-30 | **Bàn phân tích (Analysis Desk)** | Mỗi mã được chấm bởi 6 "chuyên viên": Kỹ thuật, Cơ bản & Định giá, Dòng tiền, Vĩ mô/Ngành, Tin tức, Rủi ro. Điểm hội tụ (convergence) → kết luận 5 mức *Mua sớm / Chờ điểm mua / Chờ nhịp chỉnh / Quan sát / Đứng ngoài* (định nghĩa ở `10-analytics-methodology.md` §6). Bảng lọc theo ngành, giai đoạn, kết luận, điểm mua sớm |
| F-31 | Tùy chỉnh trọng số chuyên viên | Người dùng tự đặt trọng số 6 vai trò, lưu nhiều preset |
| F-35 | **Hỏi AI** | Hỏi đáp bằng tiếng Việt về mã, ngành, thị trường, so sánh, rủi ro. Câu trả lời dựng từ dữ liệu đã tính (6 điểm, kết luận, BCTC, sóng ngành, regime), hiển thị các bước suy luận, khối dữ liệu có cấu trúc và nguồn. Hai chế độ: nhanh / sâu. Chi tiết seam: `11-web-as-built.md` §8. Có gọi LLM theo yêu cầu hay không: `12-architecture-exploration.md` Q7 |
| F-36 | **Agents** | Tác vụ tự động theo lịch hoặc theo sự kiện, từ 6 mẫu: soát BCTC, so sánh cùng ngành, theo dõi tin, kiểm tra luận điểm, dòng tiền, bản tin. Mỗi agent có mục tiêu, danh sách mã, lịch, kênh nhận; có nhật ký chạy |
| F-40 | **Radar mua sớm** | Quét toàn thị trường (~1.600 mã, lọc thanh khoản): nền giá, khoảng cách tới pivot, khối lượng tương đối, RS, ngành đang vào sóng. Xếp hạng **Early Score** |
| F-41 | Bộ lọc tùy chỉnh (Screener) | Builder điều kiện: chỉ báo, cơ bản, dòng tiền, ngành; lưu bộ lọc |
| F-42 | **Cảnh báo tín hiệu (Alerts)** | Gửi khi mã chạm vùng mua, vượt pivot kèm volume, thủng dừng lỗ, đổi kết luận, đổi pha ngành. Kênh: in-app, email, Telegram, Zalo OA, Web Push |
| F-43 | Backtest tín hiệu | Thống kê lịch sử của tín hiệu: win-rate, R trung bình, drawdown theo pha ngành/regime |
| F-50 | **Chi tiết mã** | Biểu đồ nến + chỉ báo (MA, RSI, MACD, Volume, pivot/nền giá), 6 góc nhìn phân tích, kế hoạch giao dịch (vùng mua, SL, TP1/TP2, R:R, tỷ trọng), BCTC, định giá, cổ đông, khối ngoại, tin liên quan |
| F-51 | So sánh mã | 2–4 mã cùng ngành: định giá, tăng trưởng, RS |
| F-52 | Bảng giá realtime | Bảng điện theo watchlist/ngành/rổ, giá trần/sàn/tham chiếu, dư mua/bán 3 bước giá |
| F-60 | **Tin tức & sự kiện** | Tổng hợp CafeF/Vietstock/công bố thông tin, gắn mã tự động, chấm sắc thái (tích cực/tiêu cực) và mức tác động, lịch sự kiện (ĐHCĐ, chia cổ tức, KQKD) |
| F-61 | Vĩ mô | Lãi suất liên ngân hàng, tỷ giá, CPI, GDP, PMI, tín dụng; liên kết với ngành bị ảnh hưởng |
| F-70 | **Watchlist** | Nhiều danh sách, ghi chú, sắp xếp, đồng bộ đa thiết bị |
| F-71 | **Danh mục (Portfolio)** | Ghi giao dịch thủ công/nhập CSV, giá vốn bình quân, lãi/lỗ đã/chưa chốt, phí và thuế, so sánh với VNINDEX (đã có lõi tính toán) |
| F-72 | **Nhật ký luận điểm** | Ghi luận điểm khi mua/bán, nhãn cảm xúc, review sau giao dịch (đã có) |
| F-73 | Paper trading | Danh mục giả lập khớp theo giá đóng cửa hoặc giá trễ. Thay cho "Order Matching" trong kiến trúc gốc |
| F-74 | Báo cáo hiệu suất cá nhân | Win-rate, R trung bình, kỷ luật dừng lỗ, so sánh benchmark |
| F-80 | Workspace nhóm | Watchlist/nhật ký chung, phân quyền, bình luận |
| F-81 | Xuất báo cáo | PDF/Excel cho khách hàng (môi giới) |
| F-82 | Public API / Webhook | Gói Team: lấy điểm số, tín hiệu, sóng ngành qua API key |
| F-90 | Tài khoản | Đăng ký/đăng nhập (email + Google), quên mật khẩu, 2FA, quản lý thiết bị |
| F-91 | Thanh toán & gói | Subscription, hóa đơn VAT điện tử, gia hạn, nâng/hạ gói, trial 7 ngày Pro |
| F-92 | Giới thiệu bạn bè | Mã ref, thưởng thêm ngày dùng |
| F-99 | **Admin console** | Sức khỏe nguồn dữ liệu (circuit breaker), lịch ingest, chất lượng dữ liệu, quản lý user/gói, duyệt bản tin, tham số mô hình |

## 4. Phân gói (Pricing & Entitlements)

### 4.1 Đề xuất giá (VND, chưa VAT)

Site hiện tại để giá USD ($20 / $100). Thị trường mục tiêu là nhà đầu tư cá nhân Việt Nam nên đề xuất chuyển sang VND và tham chiếu mặt bằng các dịch vụ trong nước (thường từ 150k đến 1 triệu/tháng):

| Gói | Tháng | Năm (−20%) | Đối tượng |
|---|---|---|---|
| **Free** | 0₫ | 0₫ | P1, kênh thu hút |
| **Pro** | 249.000₫ | 2.390.000₫ | P1 nghiêm túc, P2 |
| **Max** | 699.000₫ | 6.710.000₫ | P2 chuyên sâu, P3 |
| **Team** | từ 2.990.000₫ (5 ghế) | Báo giá | P4 |

Trial: 7 ngày Pro, không cần thẻ (VietQR không hỗ trợ trừ tiền tự động, nên trial là trial thật, không auto-charge).

### 4.2 Ma trận tính năng

| Tính năng | Free | Pro | Max | Team |
|---|---|---|---|---|
| Tổng quan thị trường (F-10) | EOD, trễ 15 phút | Realtime | Realtime | Realtime |
| Market Regime + tỷ trọng (F-11) | Trạng thái | + Tỷ trọng | + Lịch sử & lý do chi tiết | ✔ |
| Chiến lược chỉ số (F-12) | Xem playbook | Tính theo vốn | + Nhiều kịch bản | ✔ |
| Sóng ngành RRG (F-20) | Ngành cấp 1, không đuôi | Cấp 2, đuôi 4 tuần | Cấp 3, đuôi 12 tuần | ✔ |
| Dòng tiền ngành (F-21) | — | ✔ | ✔ + khối ngoại theo ngành | ✔ |
| Bàn phân tích (F-30) | VN30 + 5 mã/ngày ngoài VN30 | Toàn bộ mã | Toàn bộ mã | ✔ |
| Chi tiết từng chuyên viên | Kết luận + tóm tắt | Toàn bộ luận điểm | Toàn bộ + lịch sử điểm | ✔ |
| Tùy chỉnh trọng số (F-31) | — | 1 preset | 10 preset | Preset chung |
| Hỏi AI (F-35) | 10 câu/ngày, chế độ nhanh, không có số kế hoạch | Không giới hạn (cần trần sử dụng hợp lý), + chế độ chuyên sâu, + đính kèm BCTC PDF | ✔ | ✔ |
| Agents (F-36) | 1 agent | 5 agent | 20 agent | ✔ |
| Radar mua sớm (F-40) | Top 10, cập nhật EOD | Đầy đủ, mỗi 15 phút | Đầy đủ, mỗi 1 phút | ✔ |
| Screener tùy chỉnh (F-41) | — | 3 bộ lọc lưu | 30 bộ lọc lưu | ✔ |
| Cảnh báo (F-42) | 3 cảnh báo, chỉ email | 30, + Telegram/Push | 200, + Zalo, + webhook | ✔ |
| Backtest tín hiệu (F-43) | Hiệu quả từng kết luận (công khai) | Thống kê có sẵn | Tự chạy theo tham số | ✔ |
| Chi tiết mã + chart (F-50) | 1 năm, 3 chỉ báo | 10 năm, toàn bộ chỉ báo | + intraday 1 phút | ✔ |
| BCTC & định giá | 4 quý | 20 quý | 40 quý + xuất Excel | ✔ |
| Kế hoạch giao dịch (vùng mua/SL/TP) | Ẩn số cụ thể | ✔ | ✔ | ✔ |
| So sánh mã (F-51) | — | 2 mã | 4 mã | ✔ |
| Bảng giá realtime (F-52) | — | 1 bảng | Không giới hạn + dư mua/bán | ✔ |
| Tin tức + sắc thái (F-60) | Trễ 1 giờ | Realtime | Realtime + bộ lọc tác động | ✔ |
| Vĩ mô (F-61) | Cơ bản | ✔ | ✔ + liên kết ngành | ✔ |
| Watchlist (F-70) | 1 danh sách, 12 mã | 10 danh sách, không giới hạn mã | Không giới hạn | Chung |
| Danh mục / Nhật ký (F-71/72) | 1 danh mục | 5 danh mục | Không giới hạn | Chung |
| Paper trading (F-73) | — | 1 tài khoản | 5 tài khoản | ✔ |
| Báo cáo hiệu suất (F-74) | — | ✔ | ✔ | ✔ |
| Workspace nhóm, xuất PDF, API (F-80..82) | — | — | Xuất PDF | ✔ |
| Hỗ trợ | Cộng đồng | Email ngày làm việc | Ưu tiên + group riêng | Onboarding |

### 4.3 Nguyên tắc kỹ thuật cho pricing

- Gói được ánh xạ thành **entitlements** (cờ + hạn mức). Code chỉ kiểm tra entitlement, **không bao giờ** kiểm tra tên gói:
  ```yaml
  # packages/contracts/entitlements.yaml
  free:  { realtime_quotes: false, quote_delay_sec: 900, radar.limit: 10, radar.refresh_sec: 86400,
           alerts.max: 3, alerts.channels: [email], watchlist.max_symbols: 12, desk.full_symbols: vn30,
           chart.history_years: 1, financials.quarters: 4, trade_plan.visible: false }
  pro:   { realtime_quotes: true, radar.limit: -1, radar.refresh_sec: 900, alerts.max: 30, ... }
  ```
- Cắt dữ liệu theo gói làm **ở BFF (server)**, không ẩn bằng CSS. Free nhận `trade_plan: { locked: true }`, không nhận số thật.
- Đổi giá hay gộp gói chỉ cần sửa file cấu hình, không phải deploy lại logic.

### 4.4 Chênh lệch giữa UI hiện tại và spec (cần chốt)

Hạn mức trong UI đang viết cứng ở nhiều file (`11-web-as-built.md` §5). Những chỗ lệch:

| Hạng mục | UI `apps/web/` | Spec §4.2 | Đề xuất |
|---|---|---|---|
| Bộ lọc lưu (F-41) | Free 1 · Pro 10 · Max 50 | Free — · Pro 3 · Max 30 | Chốt một bộ số, ghi vào `entitlements.yaml` |
| Hỏi AI (F-35) | Free 10 câu/ngày, chỉ chế độ nhanh, không đính kèm PDF; Pro/Max không giới hạn | Chưa có trước v0.2 (bảng §4.2 ghi theo UI) | Chốt trần sử dụng cho Pro/Max; thêm khóa vào `entitlements.yaml` |
| Agents (F-36) | 1 · 5 · 20 | Chưa có trước v0.2 | Như trên |

Theo dõi ở `12-architecture-exploration.md` Q9.

## 5. User flows chính

1. **Khám phá → đăng ký:** Google search "phân tích HPG" → `/ma/HPG` (SEO) → thấy điểm hội tụ bị làm mờ → đăng ký Free → onboarding chọn 3 ngành quan tâm → Tổng quan.
2. **Thói quen hằng ngày (Pro):** 8h45 nhận email/Telegram "Market Brief" → mở Tổng quan (regime, tỷ trọng) → Sóng ngành → Radar lọc theo ngành Khởi sóng/Sóng mạnh → thêm vào watchlist → đặt cảnh báo "vượt pivot + vol > 1.5x".
3. **Hành động khi có tín hiệu:** 10h12 nhận push "SSI vượt pivot 33.19, vol 1.8x" → mở Chi tiết mã → xem kế hoạch (vùng mua, SL, tỷ trọng theo vốn) → đặt lệnh ở công ty chứng khoán của mình → ghi giao dịch vào Danh mục + luận điểm vào Nhật ký.
4. **Review cuối tuần:** Báo cáo hiệu suất → các lệnh vi phạm dừng lỗ → cập nhật nhật ký.

## 6. Yêu cầu phi chức năng (NFR)

| Hạng mục | Mục tiêu |
|---|---|
| Độ trễ BFF (p95) | < 150ms khi cache hit; < 600ms khi cache miss |
| Độ trễ giá realtime (nguồn → trình duyệt) | < 1,5s p95 trong phiên |
| Radar refresh | Max: 60s · Pro: 15 phút · Free: EOD |
| Hoàn tất ETL đêm | Trước 06:00 (sẵn sàng cho bản tin 07:30) |
| Uptime dashboard | 99,5% trong giờ giao dịch (09:00–15:00, T2–T6) |
| Khả năng chịu lỗi nguồn | Một nguồn chết thì UI vẫn chạy với dữ liệu cũ + nhãn "Dữ liệu trễ X phút" |
| Đồng thời | Thiết kế cho 10.000 WS connection / node Go |
| Bảo mật | OWASP ASVS L2, bcrypt/argon2id, cookie HttpOnly, rate-limit, audit log thanh toán |
| Quan sát (observability) | OpenTelemetry traces, Prometheus metrics, log JSON có `trace_id` |
| Đúng dữ liệu | Giá điều chỉnh theo sự kiện quyền (cổ tức, phát hành); đối soát chéo 2 nguồn mỗi đêm |

## 7. Chỉ số thành công (North Star & KPI)

- **North Star:** *Số người dùng trả phí hoạt động hằng tuần (WAU paid)*.
- Kích hoạt: % user mới đặt ≥ 1 cảnh báo trong 3 ngày đầu (mục tiêu 35%).
- Chuyển đổi Free → Pro trong 30 ngày: 3–5%.
- Giữ chân: churn tháng của gói trả phí < 8%.
- Chất lượng tín hiệu (minh bạch công khai): thống kê win-rate/R của Radar theo quý.

## 8. Pháp lý & rủi ro sản phẩm (bắt buộc xử lý trước khi thu tiền)

1. **Tư vấn đầu tư chứng khoán là ngành nghề kinh doanh có điều kiện** (Luật Chứng khoán 2019). Các nhãn "Mua sớm", "Tỷ trọng gợi ý 13% vốn" bán theo gói trả phí có thể bị xem là tư vấn đầu tư. **Cần luật sư** tư vấn cách định vị (công cụ phân tích dựa trên thuật toán, không cá nhân hóa) và câu chữ. Có thể cần đổi nhãn thành *"Tín hiệu kỹ thuật: Mua sớm"*, cộng disclaimer ở mọi màn hình.
2. **Bản quyền dữ liệu:** quyền truy cập API, quyền lưu/hiển thị và quyền phân phối lại là các phạm vi khác nhau. Điều khoản DNSE yêu cầu chấp thuận bằng văn bản cho việc cung cấp dữ liệu bên thứ ba, kể cả dữ liệu đã xử lý. Điều khoản SSI đã rà soát nói rõ về FastConnect API Trading; phạm vi áp dụng cho key chỉ đọc market data cần xác nhận. Với VCI/KBS chưa có quyền phân phối được xác nhận. Trước khi public/thu phí, lấy điều khoản cho đúng nguồn và sản phẩm. Xem `04-data-sources.md`, `08-api-providers.md` và `16-provider-selection.md`.
3. **Vnstock:** hiện không nằm trong runtime ingest của VietLens. `vnstock-oapi` là phần mềm kết nối với license riêng, không phải data provider và không cấp quyền dữ liệu nguồn. Cần rà soát version/license trước khi tích hợp; các khẳng định cũ về PyPI quarantine hoặc ghi file cấu hình AI chưa được xác minh bằng nguồn gốc hiện hành trong lần rà soát này. Adapter VCI hiện là client riêng; điều đó không thay thế quyền dữ liệu hoặc đánh giá điều khoản nguồn.
4. **Bảo vệ dữ liệu cá nhân:** Nghị định 13/2023/NĐ-CP. Cần chính sách quyền riêng tư, đồng ý xử lý dữ liệu, quy trình xóa tài khoản.
5. **Hóa đơn điện tử** cho giao dịch thu phí (Nghị định 123/2020).
