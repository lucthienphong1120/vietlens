# Tự chạy VietLens với nguồn dữ liệu riêng

VietLens là dự án mã nguồn mở tự host. Bạn có thể chạy phân tích ngày mà không cần key DNSE; nếu bật realtime DNSE thì dùng API key của chính mình. Dự án không vận hành dịch vụ phát lại dữ liệu thị trường.

> Lý do: Điều khoản LightSpeed API của DNSE (mục đ) chỉ cho phép dùng dữ liệu cho hoạt động giao dịch chứng khoán của chính khách hàng, và không được cung cấp cho bên thứ ba, kể cả sau khi đã xử lý, trừ khi DNSE đồng ý bằng văn bản.
> Xem điều khoản: https://hdsd.dnse.com.vn/die-u-khoa-n-di-ch-vu-dnse/dieu-khoan-san-pham-dich-vu/dieu-khoan-san-pham-lightspeed-api
> Không phát lại dữ liệu DNSE cho người khác nếu chưa có văn bản chấp thuận của DNSE.

## 1. Bạn có cần key DNSE không?

Không bắt buộc. Thiếu key DNSE thì vẫn chạy được:

- web app, Gateway, analytics và bộ lọc;
- dữ liệu ngày từ VCI (`task ingest:slice`), không cần key riêng.

VCI ở đây là nguồn không chính thức mà adapter hiện tại gọi trực tiếp. Endpoint có thể đổi hoặc từ chối truy cập; không có cơ sở để cam kết luôn miễn phí, ổn định hay được phép dùng để phân phối lại dữ liệu.

Key DNSE chỉ cần cho hai việc:

| Thành phần | Việc dùng DNSE | Thiếu key thì |
|---|---|---|
| `ingest-rt` (`services/gateway/cmd/ingest-rt`) | Giá realtime qua WebSocket, tự chuyển sang REST polling nếu stream lỗi | Không khởi động; app hiện dữ liệu đóng cửa |
| Job lịch (`services/py/ingest/.../jobs/calendar.py`) | Các ngày giao dịch sắp tới (`/market/working-dates`) | Job báo lỗi; các phiên đã qua vẫn lấy từ lịch sử VNINDEX |

VietLens chỉ **đọc dữ liệu thị trường** và tạo phân tích/kế hoạch tham khảo; dự án không đặt lệnh. Đọc market data DNSE cần API Key/Secret nhưng không cần Trading Token; OTP không phải thao tác cần lặp lại để lấy giá.

## 2. Lấy API Key và API Secret (LightSpeed API)

1. **Có tài khoản chứng khoán DNSE đang hoạt động.** Ghi chú nghiên cứu của dự án (`docs/08-api-providers.md` §1) cho rằng tài khoản đăng nhập bằng Google không đăng ký được. Điểm này chưa kiểm chứng lại.
2. Đăng nhập **EntradeX Web**, vào **Thông tin tài khoản → LightSpeed API**: https://entradex.dnse.com.vn/thong-tin-ca-nhan/light-speed
3. Bấm **Đăng ký**, đọc và đồng ý điều khoản.
4. Chọn phương thức OTP (Smart OTP hoặc Email OTP). OTP chỉ dùng khi đặt lệnh; VietLens không dùng.
5. Hệ thống cấp **API Key** và **API Secret**. **Secret chỉ hiện một lần**: chép ngay vào trình quản lý mật khẩu.
6. Tạo key mới hoặc thu hồi key thì cặp cũ mất hiệu lực ngay.

Tổ chức (không phải cá nhân) đăng ký qua email hello@dnse.com.vn và ký hợp đồng.

Tài liệu chính thức: https://developers.dnse.com.vn/docs/guide/intro/api_platform/

## 3. Điền key vào VietLens

```bash
cp infra/.env.example infra/.env
```

Mở `infra/.env` và điền:

```dotenv
DNSE_API_KEY=<API Key của bạn>
DNSE_API_SECRET=<API Secret của bạn>

# Bắt buộc, mỗi giá trị dài ít nhất 32 ký tự. Tự sinh, đừng dùng giá trị mẫu:
BETTER_AUTH_SECRET=<openssl rand -hex 32>
HM_INTERNAL_SECRET=<openssl rand -hex 32>

# Email được quyền vào trang Quản trị / Hạ tầng (tuỳ chọn)
HM_ADMIN_EMAILS=you@example.com
```

`infra/.env` đã nằm trong `.gitignore`. Đừng commit file này và đừng đưa key vào CI công khai.

## 4. Chạy

Cần Node ≥ 22.13, pnpm ≥ 11.10, Docker, Go 1.25, uv và go-task.

```bash
pnpm install --frozen-lockfile
task infra:up          # Postgres/Timescale, Redis, NATS, MinIO, Mailpit
task db:reset          # migrate + seed
task ingest:slice      # nạp dữ liệu ngày từ VCI (không cần key)
task dev:gateway       # Gateway ở :8081
task dev:ingest-rt     # giá realtime từ DNSE (cần key)
HM_MARKET_SOURCE=gateway pnpm dev   # web ở http://localhost:3000
```

Email xác thực tài khoản ở local nằm trong Mailpit: http://localhost:8025

Nếu chưa có DNSE, bỏ `task dev:ingest-rt`; phần ingest ngày từ VCI và analytics vẫn dùng được, nhưng không có realtime. TCBS hiện chưa được VietLens tích hợp; access token TCBS 8 giờ chỉ liên quan nếu sau này có adapter TCBS riêng.

## 5. Cách xác thực với DNSE (để tự gọi API)

- **REST** (`https://openapi.dnse.com.vn`): header `x-api-key`, `Date` (RFC 1123, lệch tối đa ±1 phút), `version`, và `X-Signature`. Chữ ký là HMAC-SHA256 base64 của
  `(request-target): get <path>\ndate: <Date>\nnonce: <32 hex>`.
  Code mẫu: `services/py/ingest/src/horsemoon_ingest/providers/dnse.py`.
- **WebSocket** (`wss://ws-openapi.dnse.com.vn/v1/stream?encoding=json` trong cấu hình hiện tại): sau message `welcome`, gửi `{"action":"auth", ...}` trong vòng 30 giây, với chữ ký là HMAC hex của `key:ts:nonce`. DNSE đóng một kết nối sau tối đa 8 giờ; pool trong `ingest-rt` tự kết nối lại và đăng ký lại subscriptions (có kiểm thử tại `services/gateway/internal/realtime/pool_test.go`).
  Code mẫu: `services/gateway/cmd/ingest-rt`.
- **Giới hạn**: REST có rate/quota theo endpoint; WebSocket giới hạn số kết nối và stream, mỗi kết nối sống tối đa 8 giờ. Mã có xử lý reconnect cho giới hạn 8 giờ, nhưng các hạn mức cụ thể cần đối chiếu [tài liệu DNSE](https://developers.dnse.com.vn/docs/guide/ratelimits/).
- DNSE có thể yêu cầu IP cố định hoặc VPN, và có thể dừng dịch vụ (điều khoản mục e, k).

## 6. Bảo mật khi tự chạy

- Sinh secret mới bằng `openssl rand -hex 32`. Web và Gateway từ chối khởi động nếu secret để trống, ngắn hơn 32 ký tự hoặc chứa `change-me`.
- `infra/docker-compose.yml` dành cho máy dev. Đừng mở các cổng Postgres, Redis hay MinIO ra Internet.
- Nếu đưa web ra ngoài, đặt nó sau một reverse proxy và cho proxy ghi đè header `X-Forwarded-For`, để giới hạn đăng nhập hoạt động đúng.

## 7. Tóm tắt nguồn và chi phí

- Không có DNSE: có thể nạp EOD qua VCI mà không cần API key cá nhân; đây là endpoint không chính thức, không có SLA và không nên coi là nguồn miễn phí lâu dài.
- Có DNSE: API Key/Secret phục vụ market-data; không cần lấy Trading Token 8 giờ. Kết nối WebSocket tự reconnect sau khi hết hạn tối đa 8 giờ.
- TCBS, FHSC và SSI chưa được cấu hình làm adapter chạy được trong bản này. So sánh và giới hạn đã xác minh theo tài liệu ở [docs/16-provider-selection.md](16-provider-selection.md).
