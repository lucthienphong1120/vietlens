# infra

`docker-compose.yml` runs the local dev data plane (docs/02-architecture.md §8). Application processes (web, gateway, Python) run on the host.

| Service | Image | Ports | Purpose |
|---|---|---|---|
| postgres | `timescale/timescaledb:2.32.2-pg16` | 5432 | Source of truth; `ohlcv_daily` and `ohlcv_1m` are hypertables |
| redis | `redis:7-alpine` | 6379 | L3 cache, quote snapshots, pub/sub, dedupe |
| nats | `nats:2-alpine` (`-js`) | 4222, 8222 (monitor) | Event bus: `ticks.*`, `signals.*`, `ingest.completed` |
| minio | `minio/minio:RELEASE.2024-12-18T13-15-44Z` | 9000, 9001 (console) | Raw zone `s3://raw/{provider}/{dataset}/…` |
| mailpit | `axllent/mailpit:v1.21.8` | 1025 (SMTP), 8025 (UI) | Captures dev email |

Every service has a named volume and a healthcheck.

```bash
cp infra/.env.example infra/.env
task infra:up          # docker compose -f infra/docker-compose.yml up -d --wait
task db:migrate        # apply db/migrations (schemas mkt and app)
task db:seed           # dev only: role passwords and one HPG scores row
task db:reset          # dev only: drop mkt and app, then migrate and seed
task infra:down        # keep volumes; `task infra:down -- -v` drops them
docker compose -f infra/docker-compose.yml config -q   # validate
```

Roles (created by the migration): `hm_gateway` reads `mkt`, has SELECT on `app.jobs` and INSERT on its columns `(owner_id, kind, params)` only (migration 0016); `hm_ingest` writes the source tables in `mkt` and cannot read `app`; `hm_analytics` reads `mkt`, writes the computed tables and works `app.jobs`. The tests `services/py/ingest/tests/test_ingest_role.py` and `services/py/analytics/tests/test_analytics_role.py` run the real write paths under these two roles, so a new table without its grant fails CI. In production every service has its own role and env file, and only migrations use the admin role. `db:seed` sets their dev passwords from `GATEWAY_DB_PASSWORD` and `INGEST_DB_PASSWORD`. Connection strings: `DATABASE_URL` (owner), `GATEWAY_DATABASE_URL`, `INGEST_DATABASE_URL`.

Known issue: `docker compose up` fails to pull `minio/minio` (pull access denied), so `task infra:up` fails. Start only Postgres with `docker compose -f infra/docker-compose.yml up -d --wait postgres`. The image still needs fixing in `docker-compose.yml`.

Deployment (`k8s/` or `fly/`) and Grafana dashboards come later.

## Triển khai production trên VPS Linux

Hướng dẫn native (systemd + nginx + PostgreSQL/TimescaleDB, không Docker): [docs/18-vps-linux-setup.md](../docs/18-vps-linux-setup.md).

Template đi kèm trong `infra/vps/`:

| Tệp | Dùng cho |
|---|---|
| `vietlens-web.service` | systemd chạy `apps/web/server.mjs` trên loopback |
| `vietlens-mailpit.service` | SMTP sink nội bộ |
| `vietlens-gateway.service` | Go data gateway (API + WS hub) |
| `vietlens-ingest-schedule.service` | Lịch ingest VCI hằng ngày |
| `vietlens-analytics-watch.service` | Tính lại analytics khi có nến mới |
| `vietlens-verdicts-fill.timer` | 02:00 mỗi đêm: chấm 30 phiên cũ còn thiếu (từ 01/2023), đủ thì không làm gì |
| `vietlens-verdicts-publish.timer` | 06:00 Chủ nhật: tính hiệu quả từng kết luận cho trang Hiệu suất tín hiệu |
| `vietlens-ingest-rt.service` | Stream realtime DNSE (chỉ bật khi có key) |
| `vietlens-alerter.service` | Đánh giá rule cảnh báo, gửi in-app + email |
| `nginx-site.conf` | vhost HTTP; certbot thêm block 443 sau khi có DNS |
| `env.runtime.example` | mẫu `.env.runtime` (không chứa giá trị thật) |
| `env.gateway.example` | mẫu `.env.gateway` cho Go gateway |
| `env.rt.example` | mẫu `.env.rt` cho DNSE realtime |
| `env.ingest.example` | mẫu `.env.ingest` cho scheduler ingest (role `hm_ingest`) |
| `env.analytics.example` | mẫu `.env.analytics` cho analytics (role `hm_analytics`) |
| `env.alerter.example` | mẫu `.env.alerter` cho alert engine |

`compose.yaml` ở gốc repo là phương án container tuỳ chọn cho máy Docker đơn giản; nó đọc toàn bộ bí mật từ môi trường (`infra/preview.env.example`).
