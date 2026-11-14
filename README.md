# Horsemoon

Terminal phân tích chứng khoán Việt Nam theo phương pháp: *sóng ngành → mã dẫn dắt → điểm mua → kỷ luật*. Không nhận lệnh, không giữ tiền.

Horsemoon là mã nguồn mở và **tự host**: bạn chạy toàn bộ trên máy của mình, tự nạp dữ liệu và dùng API key DNSE của chính bạn. Dự án không vận hành dịch vụ dữ liệu chung và không phát lại dữ liệu thị trường cho người khác.

> Horsemoon là công cụ phân tích, **không phải khuyến nghị đầu tư**. Mọi quyết định mua bán là của bạn.

![Kiến trúc và bộ máy Quant của Horsemoon](docs/assets/horsemoon-architecture.png)

Dữ liệu đi từ DNSE/VCI qua ingest vào Postgres + Timescale. Pipeline analytics chạy mỗi tối để tính chế độ thị trường, sóng ngành (RRG), điểm của 6 nhà phân tích, điểm hội tụ, Radar mua sớm và kế hoạch giao dịch. Go Gateway phục vụ kết quả cho web. Công thức chi tiết ở [docs/10-analytics-methodology.md](docs/10-analytics-methodology.md).

![Luồng phân tích của Horsemoon trong một phiên](docs/assets/horsemoon-analytics-board.png)

Một phiên cuối ngày đi qua bốn bước: đầu vào và chỉ báo nền, bối cảnh thị trường và ngành, chấm điểm từng mã, rồi ra kết luận kèm kế hoạch giao dịch. Số trên ảnh là số minh hoạ.

## Tự host trong 15 phút

### 1. Cài công cụ

Node ≥ 22.13, pnpm ≥ 11.10, Docker, Go 1.25, [uv](https://docs.astral.sh/uv/) và [go-task](https://taskfile.dev).

### 2. Lấy mã nguồn và cấu hình

```bash
git clone https://github.com/RinNguyens/rinng-horsemoon.git
```

```bash
cd rinng-horsemoon && pnpm install --frozen-lockfile && cp infra/.env.example infra/.env
```

Mở `infra/.env` và điền:

```dotenv
# Bắt buộc, mỗi giá trị ≥ 32 ký tự. Sinh bằng: openssl rand -hex 32
BETTER_AUTH_SECRET=
HM_INTERNAL_SECRET=

# Giá realtime (tuỳ chọn, xem mục DNSE bên dưới)
DNSE_API_KEY=
DNSE_API_SECRET=

# Đăng nhập bằng Google (tuỳ chọn; để trống thì ẩn nút)
# Redirect URI: http://localhost:3000/api/auth/callback/google
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
```

Web và Gateway từ chối khởi động nếu secret để trống, ngắn hơn 32 ký tự hoặc còn giá trị mẫu. `infra/.env` đã nằm trong `.gitignore`; đừng commit file này.

### 3. Dựng database và nạp dữ liệu

```bash
task infra:up
```

```bash
task db:reset
```

```bash
task ingest:all
```

`task ingest:all` nạp từ nguồn công khai: danh sách mã, 10 năm nến ngày, lịch giao dịch, dòng tiền, doanh nghiệp, báo cáo tài chính, sự kiện, tin tức và vĩ mô. Lần đầu mất vài giờ và chạy tiếp được nếu bị ngắt. Muốn thử nhanh với 8 mã thì dùng `task ingest:slice`.

Sau đó tính chỉ báo, bộ lọc và chế độ thị trường:

```bash
task analytics:daily
```

### 4. Chạy

```bash
task dev
```

Mở http://localhost:3000 và đăng ký tài khoản. Email xác thực ở local nằm trong Mailpit: http://localhost:8025

Giữ dữ liệu luôn mới (ingest theo lịch, analytics, giá realtime DNSE) bằng một terminal khác:

```bash
task dev:pipeline
```

Không có key DNSE thì bỏ `dev:pipeline`, chạy `task ingest:daily && task analytics:daily` mỗi tối; app hiện dữ liệu đóng cửa.

## Giá realtime với DNSE

Horsemoon dùng **[DNSE](https://www.dnse.com.vn) LightSpeed API** cho giá realtime trong phiên và lịch giao dịch sắp tới. Đây là API chính thức cho nhà đầu tư cá nhân: chỉ cần tài khoản chứng khoán DNSE là đăng ký được ngay trên EntradeX, có cả REST lẫn WebSocket, kèm [tài liệu cho lập trình viên](https://developers.dnse.com.vn/docs/guide/intro/api_platform/).

Nếu bạn chưa có tài khoản, mở tài khoản DNSE để vừa giao dịch vừa có giá realtime cho Horsemoon:

1. Mở tài khoản chứng khoán tại [dnse.com.vn](https://www.dnse.com.vn).
2. Vào **EntradeX Web → Thông tin tài khoản → [LightSpeed API](https://entradex.dnse.com.vn/thong-tin-ca-nhan/light-speed)**, bấm **Đăng ký** và đồng ý điều khoản.
3. Chép **API Key** và **API Secret** vào `infra/.env`. Secret chỉ hiện một lần.

Horsemoon chỉ đọc dữ liệu thị trường, không đặt lệnh, không cần trading token hay OTP. Hướng dẫn đầy đủ: [docs/15-self-host-dnse.md](docs/15-self-host-dnse.md).

> Điều khoản LightSpeed API chỉ cho phép dùng dữ liệu cho chính bạn. **Đừng public một bản Horsemoon chạy bằng key của bạn cho người khác dùng.**

## Monorepo

| Đường dẫn | Nội dung |
|---|---|
| [`apps/web`](apps/web) | TanStack Start: landing, auth, dashboard; BFF-Edge (session, workspace) |
| [`services/gateway`](services/gateway) | Go Data Gateway nội bộ (`/internal/v1/*`), `ingest-rt`, `alerter` |
| [`services/py`](services/py) | uv workspace: `common`, `ingest`, `analytics` |
| [`packages/contracts`](packages/contracts) | JSON Schema, OpenAPI, `entitlements.yaml` |
| [`infra`](infra) | docker-compose: Postgres/Timescale, Redis, NATS, MinIO, Mailpit |
| [`docs`](docs) | Toàn bộ tài liệu, bắt đầu từ [`docs/00-README.md`](docs/00-README.md) |
| [`prototype`](prototype) | Bản thiết kế UI gốc (đã port, chỉ để tra cứu) |

Các lệnh khác: `task --list`. Hay dùng: `task test`, `task lint`, `task gen` (sinh type TS từ contracts), `task db:reset` (xoá schema `mkt`/`app`, migrate, seed; chỉ dev).
## Bảo mật

- `infra/docker-compose.yml` dành cho máy cá nhân. Đừng mở các cổng Postgres, Redis, MinIO hay Gateway ra Internet.
- Nếu đưa web ra ngoài, đặt nó sau reverse proxy có HTTPS. Chi tiết ở [docs/15 §6](docs/15-self-host-dnse.md).

## Giấy phép

Mã nguồn phát hành theo [MIT](LICENSE). Dữ liệu thị trường lấy từ DNSE, VCI và các nguồn tin thuộc các bên đó và chịu điều khoản của họ.
