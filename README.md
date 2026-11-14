# Horsemoon

Terminal phân tích chứng khoán Việt Nam theo phương pháp: *sóng ngành → mã dẫn dắt → điểm mua → kỷ luật*. Không nhận lệnh, không giữ tiền.

**Trạng thái (08/11/2026):** UI web chạy trên dữ liệu snapshot. Lát cắt dọc đầu tiên đã xong: trang `/dashboard/stocks/HPG` đọc nến thật và kế hoạch theo gói qua Gateway từ Postgres (8 mã nạp từ VCI). ADR 0001–0004 đã chấp nhận ([docs/12](docs/12-architecture-exploration.md), [docs/adr](docs/adr)).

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

## Bắt đầu

Yêu cầu: Node ≥ 22.13, pnpm ≥ 11.10. Tuỳ phần: Go 1.25, [uv](https://docs.astral.sh/uv/), [go-task](https://taskfile.dev), Docker.

```bash
pnpm install --frozen-lockfile
```

```bash
pnpm dev
```

Mở http://localhost:3000. Các lệnh chéo ngôn ngữ: `task --list`. Chính: `task dev`, `task test`, `task lint`, `task gen` (sinh type TS từ contracts), `task infra:up`, `task db:migrate`, `task db:seed`, `task db:reset` (xoá schema `mkt`/`app`, migrate, seed; chỉ dev), `task ingest:slice` (nạp 8 mã từ VCI, gọi mạng thật), `task smoke:gateway` (kiểm trang HPG ở chế độ gateway).

Chạy lát cắt dọc: `cp infra/.env.example infra/.env`, điền `BETTER_AUTH_SECRET` và `HM_INTERNAL_SECRET` (`openssl rand -hex 32`; web và Gateway từ chối khởi động nếu để trống hoặc dùng giá trị mẫu) → `task infra:up && task db:reset && task ingest:slice` → chạy Gateway với `DATABASE_URL` → `HM_MARKET_SOURCE=gateway pnpm dev`. Chi tiết ở README từng thư mục.

Giá realtime cần API key DNSE của chính bạn: xem [docs/15-self-host-dnse.md](docs/15-self-host-dnse.md). Dự án không phát lại dữ liệu DNSE cho người khác.

## Giấy phép

Mã nguồn phát hành theo [MIT](LICENSE). Dữ liệu thị trường lấy từ DNSE/VCI thuộc các nhà cung cấp đó và chịu điều khoản của họ.
