# VietLens

Terminal phân tích chứng khoán Việt Nam theo phương pháp: *sóng ngành → mã dẫn dắt → điểm mua → kỷ luật*. Không nhận lệnh, không giữ tiền.

VietLens là dự án cá nhân của `lucthienphong1120`, được đổi tên và phát triển tiếp từ [Horsemoon](https://github.com/RinNguyens/rinng-horsemoon) theo giấy phép MIT. Đây là ứng dụng **tự host**: bạn chạy toàn bộ trên máy của mình và tự cấu hình nguồn dữ liệu; dự án không vận hành dịch vụ dữ liệu chung.

> VietLens là công cụ phân tích, **không phải khuyến nghị đầu tư**. Mọi quyết định mua bán là của bạn.

![Sơ đồ kiến trúc của VietLens](docs/assets/vietlens-architecture.svg)

Dữ liệu ngày hiện có thể nạp từ VCI mà không cần API key riêng; VCI là nguồn không chính thức, có thể thay đổi hoặc chặn truy cập và không có cam kết miễn phí lâu dài. DNSE LightSpeed là tùy chọn cho realtime, cần API Key/Secret. Pipeline analytics chạy mỗi tối để tính chế độ thị trường, sóng ngành (RRG), điểm của 6 nhà phân tích, điểm hội tụ, Radar mua sớm và kế hoạch phân tích. Go Gateway phục vụ kết quả cho web. Công thức ở [docs/10-analytics-methodology.md](docs/10-analytics-methodology.md), so sánh nguồn dữ liệu ở [docs/16-provider-selection.md](docs/16-provider-selection.md).

![Luồng phân tích của VietLens trong một phiên](docs/assets/vietlens-analytics-flow.svg)

Một phiên cuối ngày đi qua bốn bước: đầu vào và chỉ báo nền, bối cảnh thị trường và ngành, chấm điểm từng mã, rồi ra kết luận kèm kế hoạch giao dịch. Số trên ảnh là số minh hoạ.

## Giao diện

Ảnh chụp từ bản chạy thật trên VPS: Go Gateway đọc dữ liệu ngày VCI, trạng thái "Dữ liệu đóng cửa" vì chưa bật realtime DNSE.

| Landing | Tổng quan |
|---|---|
| ![Landing](docs/assets/screenshots/landing.png) | ![Tổng quan](docs/assets/screenshots/overview.png) |
| Mở bằng câu hỏi thị trường đang ở đâu, rồi dẫn vào terminal. | Chỉ số, chế độ thị trường, độ rộng và cơ hội trong phiên. |

| Bàn phân tích | Cổ phiếu |
|---|---|
| ![Bàn phân tích](docs/assets/screenshots/analysis-desk.png) | ![Cổ phiếu HPG](docs/assets/screenshots/stock-hpg.png) |
| Sáu nhà phân tích chấm điểm, điểm hội tụ và kết luận cho từng mã. | Kết luận, kế hoạch, sáu góc nhìn và vùng giá của một mã. |

| Biểu đồ | Hỏi AI |
|---|---|
| ![Biểu đồ HPG](docs/assets/screenshots/chart-hpg.png) | ![Hỏi AI](docs/assets/screenshots/ask-ai.png) |
| Nến ngày kèm MA, Bollinger, RSI, MACD và profile khối lượng. | Hỏi bằng tiếng Việt; câu trả lời dựa trên dữ liệu của phiên. |

Cách dùng từng màn hình: [docs/19-user-guide.md](docs/19-user-guide.md).

## Tự host trong 15 phút

> Trên VPS Linux đã có nginx, dùng hướng dẫn native (systemd + PostgreSQL/TimescaleDB + nginx, không Docker): [docs/18-vps-linux-setup.md](docs/18-vps-linux-setup.md).

### 1. Cài công cụ

Node ≥ 22.13, pnpm ≥ 11.10, Docker, Go 1.25, [uv](https://docs.astral.sh/uv/) và [go-task](https://taskfile.dev).

### 2. Lấy mã nguồn và cấu hình

```bash
git clone https://github.com/lucthienphong1120/vietlens.git
```

```bash
cd vietlens && pnpm install --frozen-lockfile && cp infra/.env.example infra/.env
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

`task ingest:all` nạp danh sách mã, nến ngày, lịch giao dịch, dòng tiền, doanh nghiệp, báo cáo tài chính, sự kiện, tin tức và vĩ mô từ các adapter hiện có. Nguồn VCI không chính thức, có thể đổi hoặc chặn endpoint; dữ liệu và quyền sử dụng phụ thuộc điều khoản của nguồn. Lần đầu mất vài giờ và chạy tiếp được nếu bị ngắt. Muốn thử nhanh với 8 mã thì dùng `task ingest:slice`.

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

Không có key DNSE thì bỏ `dev:pipeline`, chạy `task ingest:daily && task analytics:daily` mỗi tối; app hiện dữ liệu đóng cửa lấy từ nguồn ingest hiện tại. Đây không phải cam kết rằng VCI miễn phí hoặc ổn định vô thời hạn.

## Giá realtime với DNSE

VietLens hiện dùng **[DNSE](https://www.dnse.com.vn) LightSpeed API** cho giá realtime trong phiên và lịch giao dịch sắp tới. Cần API Key/Secret; đọc dữ liệu thị trường không cần Trading Token. WebSocket DNSE đóng kết nối sau tối đa 8 giờ; tiến trình `ingest-rt` tự kết nối lại và đăng ký lại stream, còn khi stream gián đoạn app chuyển sang REST polling. Xem [tài liệu DNSE](https://developers.dnse.com.vn/docs/guide/intro/api_platform/) và [hướng dẫn tự host](docs/15-self-host-dnse.md).

Nếu bạn chưa có tài khoản DNSE, vẫn chạy được VietLens với dữ liệu ngày từ adapter VCI; chỉ thiếu luồng realtime DNSE.

1. Mở tài khoản chứng khoán tại [dnse.com.vn](https://www.dnse.com.vn).
2. Vào **EntradeX Web → Thông tin tài khoản → [LightSpeed API](https://entradex.dnse.com.vn/thong-tin-ca-nhan/light-speed)**, bấm **Đăng ký** và đồng ý điều khoản.
3. Chép **API Key** và **API Secret** vào `infra/.env`. Secret chỉ hiện một lần.

VietLens chỉ đọc dữ liệu và tạo phân tích/kế hoạch tham khảo; **không đặt lệnh**. DNSE là nguồn tùy chọn, không phải điều kiện để mở app.

TCBS chưa có adapter trong bản này. Nếu tích hợp sau, JWT TCBS có hạn tối đa 8 giờ và phải lấy theo quy trình API Key + iOTP; thêm TCBS key vào `.env` hiện tại không tự làm VietLens dùng TCBS.

> API key miễn phí (nếu nhà cung cấp có cấp) không đồng nghĩa được phân phối dữ liệu cho bên thứ ba. Kiểm tra điều khoản của từng nguồn trước khi mở dịch vụ cho người khác.

Tài liệu so sánh hiện trạng, tính phí và độ phù hợp của các nguồn: [docs/16-provider-selection.md](docs/16-provider-selection.md).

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

Mã nguồn phát hành theo [MIT](LICENSE). VietLens là bản phát triển tiếp từ Horsemoon; thông báo copyright và điều khoản MIT gốc được giữ nguyên. Xem [NOTICE](NOTICE.md) để biết nguồn gốc và maintainer của bản fork. Một số tên package, module và schema `horsemoon` được giữ nguyên để tránh phá vỡ import/migration hiện có. Dữ liệu thị trường lấy từ nhà cung cấp bên thứ ba và chịu điều khoản riêng của họ.
