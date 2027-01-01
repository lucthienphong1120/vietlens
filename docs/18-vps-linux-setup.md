# 18 · Triển khai trên VPS Linux (native, không Docker)

Hướng dẫn này dựng VietLens trực tiếp trên một VPS Ubuntu 24.04: Node chạy web, PostgreSQL 16 + TimescaleDB chạy cụm riêng, Mailpit nhận email, nginx làm cổng công khai, systemd giữ các tiến trình sống. Không dùng Docker cho ứng dụng.

Đây là đường triển khai khuyến nghị khi VPS đã có sẵn nginx và các website khác. Nếu chỉ cần một môi trường thử nhanh bằng container, xem `compose.yaml` và `infra/preview.env.example`.

## Kiến trúc

```text
Internet
   │  :80 / :443
   ▼
nginx (conf.d/<domain>.conf)
   │  proxy_pass 127.0.0.1:3002
   ▼
vietlens-web.service  (node server.mjs)
   │                         │
   │ SMTP 127.0.0.1:1025     │ PostgreSQL 127.0.0.1:5433
   ▼                         ▼
vietlens-mailpit.service   cluster 16/vietlens (TimescaleDB)
```

- Web chỉ nghe trên loopback, không mở cổng ra ngoài.
- Database và Mailpit cũng chỉ nghe trên loopback.
- nginx là cổng duy nhất; TLS do certbot quản lý.

## Yêu cầu

- Ubuntu 24.04 (hoặc cùng họ Debian), quyền `sudo`.
- Tên miền đã trỏ về VPS (ví dụ `vietlens.example.com`).
- Node.js ≥ 22.13, pnpm 11.10, PostgreSQL 16.
- Tối thiểu 1 vCPU / 1 GB RAM; nên có swap ≥ 2 GB. Build trên máy 1 GB vẫn chạy được nhưng chậm hơn.

Các lệnh dưới đây dùng các biến sau, thay bằng giá trị của bạn:

```bash
APP_DOMAIN=vietlens.example.com
APP_USER=vietlens
APP_DIR=/opt/vietlens
DB_PORT=5433
DB_NAME=vietlens
DB_USER=vietlens
GATEWAY_PORT=3002
```

## 1. Node.js và pnpm

Nếu máy chưa có Node 22:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
```

Cài pnpm đúng phiên bản mà lockfile yêu cầu:

```bash
sudo npm i -g pnpm@11.10.0
node -v   # >= 22.13
pnpm -v   # 11.10.0
```

## 2. PostgreSQL 16 + TimescaleDB

Cài PostgreSQL 16 từ kho Ubuntu:

```bash
sudo apt-get update
sudo apt-get install -y postgresql-16 postgresql-client-16
```

Thêm kho TimescaleDB:

```bash
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://packagecloud.io/timescale/timescaledb/gpgkey \
  | sudo gpg --dearmor --yes -o /etc/apt/keyrings/timescaledb.gpg
echo "deb [signed-by=/etc/apt/keyrings/timescaledb.gpg] https://packagecloud.io/timescale/timescaledb/ubuntu/ noble main" \
  | sudo tee /etc/apt/sources.list.d/timescaledb.list
sudo apt-get update
```

Chọn bản TimescaleDB khớp **đúng bản minor** của PostgreSQL đang cài. Ví dụ với PostgreSQL 16.15:

```bash
apt-cache madison timescaledb-2-postgresql-16 | head
# 2.32.2~ubuntu24.04-1616  ← cần PG >= 16.16, không cài được
# 2.32.1~ubuntu24.04-1615  ← khớp PG 16.15
```

Cài cả extension và loader cùng một phiên bản, nếu không apt sẽ kéo loader mới nhất và đòi nâng cấp PostgreSQL:

```bash
TS_VER=2.32.1~ubuntu24.04-1615
sudo apt-get install -y \
  timescaledb-2-postgresql-16=$TS_VER \
  timescaledb-2-loader-postgresql-16=$TS_VER
```

Tạo cụm riêng ở cổng 5433 để không đụng cụm `main` đang phục vụ ứng dụng khác:

```bash
sudo pg_createcluster 16 vietlens -p 5433 --start
```

Chỉnh cấu hình cho máy nhỏ và bật TimescaleDB:

```bash
CONF=/etc/postgresql/16/vietlens/postgresql.conf
sudo sed -i "s/^#\?shared_preload_libraries = .*/shared_preload_libraries = 'timescaledb'/" "$CONF"
sudo sed -i "s/^#\?listen_addresses = .*/listen_addresses = '127.0.0.1'/" "$CONF"
sudo sed -i "s/^shared_buffers = .*/shared_buffers = 128MB/" "$CONF"
sudo sed -i "s/^work_mem = .*/work_mem = 8MB/" "$CONF"
sudo sed -i "s/^maintenance_work_mem = .*/maintenance_work_mem = 64MB/" "$CONF"
sudo sed -i "s/^effective_cache_size = .*/effective_cache_size = 256MB/" "$CONF"
sudo sed -i "s/^max_connections = .*/max_connections = 40/" "$CONF"
sudo pg_ctlcluster 16 vietlens restart
```

Kiểm tra:

```bash
sudo -u postgres psql -p 5433 -tAc "SHOW shared_preload_libraries"     # timescaledb
sudo -u postgres psql -p 5433 -tAc "SELECT default_version FROM pg_available_extensions WHERE name='timescaledb'"
```

Tạo role và database. Role cần quyền superuser vì migration đầu tiên chạy `CREATE EXTENSION timescaledb` và tạo các role dịch vụ:

```bash
DB_PASSWORD=$(openssl rand -hex 24)
sudo -u postgres psql -p 5433 -v ON_ERROR_STOP=1 \
  -c "CREATE ROLE $DB_USER LOGIN SUPERUSER PASSWORD '$DB_PASSWORD'"
sudo -u postgres psql -p 5433 -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE $DB_NAME OWNER $DB_USER"
printf '%s' "$DB_PASSWORD" | sudo tee "$APP_DIR/.dbpw" >/dev/null
sudo chmod 600 "$APP_DIR/.dbpw"
```

## 3. Mã nguồn và build

Tạo user hệ thống riêng và thư mục ứng dụng:

```bash
sudo useradd --system --create-home --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
sudo -u "$APP_USER" git clone https://github.com/lucthienphong1120/vietlens.git "$APP_DIR"
```

Nếu mã nguồn đã có sẵn trên máy, chỉ cần đặt nó vào `$APP_DIR` và đảm bảo user `$APP_USER` đọc được.

```bash
sudo -u "$APP_USER" bash -lc "
  cd $APP_DIR
  pnpm install --frozen-lockfile
  pnpm --filter @horsemoon/web build
"
```

Build tạo `apps/web/dist`. `server.mjs` là entrypoint production, đọc `PORT` và `HOST`.

## 4. Cấu hình runtime, migration và tài khoản demo

Tạo file môi trường từ mẫu (không commit file thật):

```bash
sudo -u "$APP_USER" cp "$APP_DIR/infra/vps/env.runtime.example" "$APP_DIR/.env.runtime"
sudo -u "$APP_USER" nano "$APP_DIR/.env.runtime"   # điền các giá trị trống
sudo chmod 600 "$APP_DIR/.env.runtime"
```

Các giá trị bắt buộc:

- `WEB_DATABASE_URL`: `postgres://hm_web:<mật khẩu trong .webdbpw>@127.0.0.1:5433/$DB_NAME?sslmode=disable`
- `BETTER_AUTH_URL`: đúng origin công khai, ví dụ `https://vietlens.example.com`
- `BETTER_AUTH_SECRET`, `HM_INTERNAL_SECRET`, `HM_WS_SECRET`: mỗi giá trị ≥ 32 ký tự, sinh bằng `openssl rand -hex 32`
- `SMTP_URL`: `smtp://127.0.0.1:1025` nếu dùng Mailpit
- `DEMO_EMAIL`, `DEMO_PASSWORD`, `DEMO_ALLOW_PRODUCTION`: chỉ cần khi muốn có tài khoản demo (xem cuối mục này); site công khai thì để trống
- `HM_ADMIN_EMAILS`: email đã xác minh được làm admin (cách nhau bằng dấu phẩy); để trống nếu chưa cần
- `HM_MARKET_SOURCE`: `snapshot` cho lần chạy đầu; đổi sang `gateway` sau khi dựng Go gateway và đặt `HM_GATEWAY_URL`
- `HM_DEFAULT_TIER`: `free`, `pro` hoặc `max` cho khách và user chưa có subscription (để trống là `max`; giá trị sai chính tả bị coi là `free` và ghi lỗi vào log)
- `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`: public key và liên hệ cho Web Push; private key đặt trong `.env.push` của worker

Chạy migration (idempotent, ghi nhớ từng file trong `public.hm_migrations`):

```bash
cd "$APP_DIR"
DB="postgres://$DB_USER:$(cat .dbpw)@127.0.0.1:5433/$DB_NAME?sslmode=disable"
psql "$DB" -v ON_ERROR_STOP=1 -q \
  -c "CREATE TABLE IF NOT EXISTS public.hm_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
for f in db/migrations/*.sql; do
  name=$(basename "$f")
  if [ -z "$(psql "$DB" -tAc "SELECT 1 FROM public.hm_migrations WHERE name = '$name'")" ]; then
    { sed '/-- +goose Down/,$d' "$f"
      printf "\nINSERT INTO public.hm_migrations(name) VALUES ('%s');\n" "$name"
    } | psql "$DB" -v ON_ERROR_STOP=1 --single-transaction -q
    echo "applied $name"
  fi
done
```

Sau khi migration tạo các role dịch vụ, đặt mật khẩu đăng nhập cho `hm_web` và
cho web dùng role này thay vì role superuser ở trên:

```bash
WEB_DB_PASSWORD=$(openssl rand -hex 24)
sudo -u postgres psql -p 5433 -v ON_ERROR_STOP=1 \
  -c "ALTER ROLE hm_web LOGIN PASSWORD '$WEB_DB_PASSWORD'"
printf '%s' "$WEB_DB_PASSWORD" | sudo tee "$APP_DIR/.webdbpw" >/dev/null
sudo chmod 600 "$APP_DIR/.webdbpw"
```

Các service dữ liệu cũng mỗi service một role và một file môi trường (ADR 0002). **Chỉ chạy khối này
khi cài mới**, vì nó ghi đè file cũ; máy đang chạy thì theo mục
"Chuyển máy đang chạy sang role riêng" bên dưới.

```bash
for s in ingest analytics gateway alerter rt; do
  pw=$(openssl rand -hex 24)
  echo "ALTER ROLE hm_$s LOGIN PASSWORD '$pw'" | sudo -u postgres psql -p 5433 -q -v ON_ERROR_STOP=1
  sudo install -o "$APP_USER" -g "$APP_USER" -m 600 "$APP_DIR/infra/vps/env.$s.example" "$APP_DIR/.env.$s"
  sudo sed -i "s/hm_$s:CHANGE_ME/hm_$s:$pw/" "$APP_DIR/.env.$s"
done; unset pw
```

| Role | File | Quyền |
|---|---|---|
| `hm_ingest` | `.env.ingest` | ghi bảng nguồn trong `mkt`; không đọc được `app` |
| `hm_analytics` | `.env.analytics` | đọc `mkt`, ghi bảng tính toán, hàng đợi `app.jobs` |
| `hm_gateway` | `.env.gateway` | đọc `mkt`; `app.jobs` chỉ của user đang gọi (RLS, 0023) |
| `hm_alerter` | `.env.alerter` | đọc `mkt`, rule và kênh cảnh báo; ghi lượt gửi |
| `hm_rt` | `.env.rt` | ghi giá realtime và nến 1 phút |

Migration vẫn chạy bằng role quản trị; web chỉ có quyền của `hm_web`
(`app.*` theo 0002/0004, `mkt.*` chỉ đọc, sequence theo 0021).

### Tài khoản demo (tùy chọn)

Site công khai không cần tài khoản này. Nếu muốn có, chạy trong `apps/web` (để resolve `pg` và `better-auth`):

```bash
cd "$APP_DIR/apps/web"
WEB_DATABASE_URL="postgres://hm_web:$(cat "$APP_DIR/.webdbpw")@127.0.0.1:5433/$DB_NAME?sslmode=disable" \
DEMO_ALLOW_PRODUCTION=1 \
DEMO_EMAIL=demo@example.com \
node scripts/seed-demo.mjs
```

- Không có `DEMO_ALLOW_PRODUCTION=1` thì script không tạo gì, trừ khi `NODE_ENV` là `development` hoặc `test`.
- Không đặt `DEMO_PASSWORD` thì script sinh mật khẩu ngẫu nhiên và in ra **một lần** lúc tạo tài khoản. Chạy lại không đổi mật khẩu.
- Tự đặt `DEMO_PASSWORD` thì phải dài 16-72 ký tự và ngẫu nhiên (`openssl rand -base64 24`); mật khẩu ngắn, lặp hoặc giống ví dụ bị từ chối. Mật khẩu khác lần trước thì thay mật khẩu cũ và đăng xuất mọi phiên demo.

Tắt tài khoản demo trên production: trước hết bỏ `DEMO_EMAIL` và `DEMO_ALLOW_PRODUCTION` khỏi file môi trường, nếu không lần khởi động container sau sẽ tạo lại. Sau đó chọn khóa hoặc xóa:

```bash
# Khóa: giữ dữ liệu, đăng nhập trả 403 BANNED_USER, xóa mọi phiên đang mở
sudo -u postgres psql -p 5433 -d "$DB_NAME" -v ON_ERROR_STOP=1 -v email=demo@example.com --single-transaction <<'SQL'
UPDATE app.users SET banned = true, ban_reason = 'demo off', ban_expires = NULL WHERE email = :'email';
DELETE FROM app.sessions WHERE user_id = (SELECT id FROM app.users WHERE email = :'email');
SQL

# Xóa hẳn: phiên, mật khẩu, workspace, cảnh báo của user bị xóa theo (ON DELETE CASCADE)
sudo -u postgres psql -p 5433 -d "$DB_NAME" -v ON_ERROR_STOP=1 -v email=demo@example.com <<'SQL'
DELETE FROM app.users WHERE email = :'email';
SQL

# Kiểm tra: đã khóa thì banned = t và sessions = 0; đã xóa thì không còn dòng nào
sudo -u postgres psql -p 5433 -d "$DB_NAME" -v email=demo@example.com <<'SQL'
SELECT u.email, u.banned, count(s.id) AS sessions
  FROM app.users u LEFT JOIN app.sessions s ON s.user_id = u.id
 WHERE u.email = :'email' OR u.id LIKE 'demo-%' GROUP BY u.id;
SQL
```

## 5. Mailpit

Tải binary và cài:

```bash
curl -fsSL -o /tmp/mailpit.tar.gz \
  https://github.com/axllent/mailpit/releases/latest/download/mailpit-linux-amd64.tar.gz
tar xzf /tmp/mailpit.tar.gz -C /tmp mailpit
sudo install -m 0755 /tmp/mailpit /usr/local/bin/mailpit
sudo install -d -o "$APP_USER" -g "$APP_USER" /var/lib/mailpit
```

Cài service mẫu:

```bash
sudo cp "$APP_DIR/infra/vps/vietlens-mailpit.service" /etc/systemd/system/
sudo sed -i "s/User=vietlens/User=$APP_USER/; s/Group=vietlens/Group=$APP_USER/" \
  /etc/systemd/system/vietlens-mailpit.service
sudo systemctl daemon-reload
sudo systemctl enable --now vietlens-mailpit
systemctl is-active vietlens-mailpit
```

Mailpit nghe SMTP ở `127.0.0.1:1025` và UI ở `127.0.0.1:8025` (chỉ nội bộ).

## 6. systemd cho web

```bash
sudo cp "$APP_DIR/infra/vps/vietlens-web.service" /etc/systemd/system/
sudo sed -i "s#/opt/vietlens#$APP_DIR#g; s/User=vietlens/User=$APP_USER/; s/Group=vietlens/Group=$APP_USER/" \
  /etc/systemd/system/vietlens-web.service
sudo systemctl daemon-reload
sudo systemctl enable --now vietlens-web
systemctl status vietlens-web --no-pager
```

Kiểm tra ứng dụng:

```bash
curl -sS http://127.0.0.1:3002/api/health     # {"status":"ok"}
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/
```

Nếu lỗi, xem log: `journalctl -u vietlens-web -n 80 --no-pager`.

### Web Push worker

Tạo cặp khóa VAPID và đặt public key vào `.env.runtime`, private key vào `.env.push`:

```bash
cd "$APP_DIR/apps/web"
npx web-push generate-vapid-keys
```

```bash
sudo tee "$APP_DIR/.env.push" >/dev/null <<EOF
WEB_DATABASE_URL=postgres://hm_web:$(cat "$APP_DIR/.webdbpw")@127.0.0.1:5433/$DB_NAME?sslmode=disable
VAPID_PUBLIC_KEY=<public key>
VAPID_PRIVATE_KEY=<private key>
VAPID_SUBJECT=mailto:admin@$APP_DOMAIN
EOF
sudo chown "$APP_USER:$APP_USER" "$APP_DIR/.env.push"
sudo chmod 600 "$APP_DIR/.env.push"
sudo cp "$APP_DIR/infra/vps/vietlens-push.service" /etc/systemd/system/
sudo sed -i "s#/opt/vietlens#$APP_DIR#g; s/User=vietlens/User=$APP_USER/; s/Group=vietlens/Group=$APP_USER/" \
  /etc/systemd/system/vietlens-push.service
sudo systemctl daemon-reload
sudo systemctl enable --now vietlens-push
```

## 7. nginx

```bash
sudo cp "$APP_DIR/infra/vps/nginx-site.conf" "/etc/nginx/conf.d/$APP_DOMAIN.conf"
sudo sed -i "s/vietlens.example.com/$APP_DOMAIN/g" "/etc/nginx/conf.d/$APP_DOMAIN.conf"
sudo nginx -t
sudo systemctl reload nginx
```

Kiểm tra vhost trước khi DNS trỏ về:

```bash
curl -sS -H "Host: $APP_DOMAIN" http://127.0.0.1/api/health
```

Nếu nginx của bạn khai báo `limit_req_zone` với tên khác, sửa dòng `limit_req` trong file conf cho khớp.

## 8. DNS và TLS

Tạo bản ghi:

| Loại | Tên | Giá trị | Ghi chú |
|---|---|---|---|
| A | `vietlens` (hoặc subdomain bạn chọn) | IP của VPS | TTL mặc định |

Nếu dùng Cloudflare, để **DNS only** (mây xám) trong lúc lấy chứng chỉ.

Khi bản ghi đã trỏ về, cấp chứng chỉ và để certbot thêm block 443 + redirect giống các domain khác:

```bash
sudo certbot --nginx -d "$APP_DOMAIN"
```

Sau đó kiểm tra:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' "https://$APP_DOMAIN/"
curl -sS "https://$APP_DOMAIN/api/health"
```

`BETTER_AUTH_URL` phải là `https://...`; cookie đăng nhập là cookie bảo mật nên chỉ hoạt động ổn định trên HTTPS.

## 9. Kiểm tra sau triển khai

```bash
# Trang công khai
curl -sS -o /dev/null -w '%{http_code}\n' "https://$APP_DOMAIN/"

# Đăng nhập bằng một tài khoản đã xác minh phải trả 200 (gõ mật khẩu vào, không để trong lịch sử lệnh)
read -rp 'Email: ' LOGIN_EMAIL; read -rsp 'Mật khẩu: ' LOGIN_PASSWORD; echo
export LOGIN_EMAIL LOGIN_PASSWORD
node -e 'process.stdout.write(JSON.stringify({ email: process.env.LOGIN_EMAIL, password: process.env.LOGIN_PASSWORD }))' |
  curl -sS -o /dev/null -w '%{http_code}\n' -X POST "https://$APP_DOMAIN/api/auth/sign-in/email" \
    -H 'content-type: application/json' -H "origin: https://$APP_DOMAIN" -d @-
unset LOGIN_EMAIL LOGIN_PASSWORD

# Sai mật khẩu phải trả 401
curl -sS -o /dev/null -w '%{http_code}\n' -X POST "https://$APP_DOMAIN/api/auth/sign-in/email" \
  -H 'content-type: application/json' -H "origin: https://$APP_DOMAIN" \
  -d '{"email":"demo@example.com","password":"wrong"}'
```

## Dữ liệu thật: ingest, gateway và realtime

### 1. Dữ liệu ngày từ VCI (không cần key)

```bash
cd "$APP_DIR"
uv sync --frozen
cd services/py/ingest
export INGEST_DATABASE_URL=$(sudo sed -n 's/^INGEST_DATABASE_URL=//p' "$APP_DIR/.env.ingest")

uv run hm-ingest run symbols
uv run hm-ingest run eod_bars                    # toàn bộ universe, có thể chạy nền
uv run hm-ingest run all                         # backfill đầy đủ: nến, flows, tài chính, tin, vĩ mô (vài giờ, chạy tiếp được)
```

Sau khi có nến, tính chỉ báo và điểm:

```bash
cd ../analytics
export ANALYTICS_DATABASE_URL=$(sudo sed -n 's/^ANALYTICS_DATABASE_URL=//p' "$APP_DIR/.env.analytics")
uv run hm-analytics run daily
uv run hm-analytics backfill                     # 260 phiên gần nhất, cần cho sóng ngành/lịch sử điểm
```

Để tự cập nhật hằng ngày, cài hai unit (đọc `.env.ingest` và `.env.analytics` đã tạo ở bước 4):

```bash
sudo cp "$APP_DIR"/infra/vps/vietlens-ingest-schedule.service "$APP_DIR"/infra/vps/vietlens-analytics-watch.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vietlens-ingest-schedule vietlens-analytics-watch
```

Lịch chạy theo `docs/04-data-sources.md` §2: EOD sau 16:40 và cửa sổ 02:00–04:30, flows 15:30/18:00, tin/vĩ mô theo lịch riêng.

### 2. Go gateway

```bash
cd "$APP_DIR/services/gateway"
CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o bin/api ./cmd/api
sudo cp "$APP_DIR/infra/vps/vietlens-gateway.service" /etc/systemd/system/
# điền các giá trị còn trống trong /opt/vietlens/.env.gateway (đã tạo ở bước 4)
sudo systemctl daemon-reload
sudo systemctl enable --now vietlens-gateway
curl -sS http://127.0.0.1:8081/healthz
```

Trong `.env.runtime`, đặt:

```dotenv
HM_MARKET_SOURCE=gateway
HM_GATEWAY_URL=http://127.0.0.1:8081
HM_GATEWAY_TIMEOUT_MS=3000
```

rồi `sudo systemctl restart vietlens-web`.

### 3. Realtime DNSE (tuỳ chọn)

Cần tài khoản DNSE và LightSpeed API key/secret; cách lấy ở `docs/15-self-host-dnse.md`.

```bash
cd "$APP_DIR/services/gateway"
CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o bin/ingest-rt ./cmd/ingest-rt
sudo cp "$APP_DIR/infra/vps/vietlens-ingest-rt.service" /etc/systemd/system/
# điền DNSE_API_KEY/DNSE_API_SECRET trong /opt/vietlens/.env.rt (đã tạo ở bước 4)
sudo systemctl daemon-reload
sudo systemctl enable --now vietlens-ingest-rt
```

`ingest-rt` mở stream trong 08:45–15:15 các ngày giao dịch, ghi `mkt.quotes_snapshot`/`ohlcv_1m` và Redis; ngoài giờ stream đóng, app hiển thị giá đóng cửa. Thiếu key thì không bật service này; app vẫn chạy dữ liệu ngày.

Nếu chỉ cần phân tích cuối ngày, bỏ qua mục này và đặt `HM_REALTIME=0` trong `.env.gateway` để trạng thái hiển thị "Dữ liệu đóng cửa" thay vì "Nguồn đang bảo trì" trong phiên.

Điều khoản DNSE chỉ cho phép dùng dữ liệu cho hoạt động giao dịch của chính khách hàng; không phát lại cho bên thứ ba nếu chưa có văn bản đồng ý.

## Cập nhật phiên bản

```bash
sudo -u "$APP_USER" bash -lc "
  cd $APP_DIR
  git pull --ff-only
  pnpm install --frozen-lockfile
  pnpm --filter @horsemoon/web build
"
# chạy lại vòng migration ở bước 4 (chỉ file mới được áp dụng), TRƯỚC khi thay binary alerter:
# từ 0025 alerter đọc cột app.alert_rules.fired_data_date, thiếu cột thì mọi cảnh báo dừng
sudo systemctl restart vietlens-web
```

Không cần chạy lại seed demo trừ khi muốn đặt lại mật khẩu demo.

## Chuyển máy đang chạy sang role riêng

Dành cho máy cài trước khi tách env: ingest và analytics còn dùng chung `.env.pipeline` với role
quản trị. Cách làm: tạo file mới bên cạnh, trỏ từng unit sang bằng drop-in của systemd, giữ nguyên
`.env.pipeline` và unit cũ. Quay lui chỉ là xoá drop-in.

- Không cần migration mới: quyền của `hm_ingest` và `hm_analytics` đã đủ từ 0020. Việc này làm trước
  hay sau khi áp 0021–0024 đều được, riêng gateway và alerter (bước 7) phải làm **sau**.
- Tránh lúc job chạy: ngày giao dịch 10:05–19:00 (nến giờ chạy ~27 phút từ phút 05 của mỗi giờ
  10–14 và 16; EOD, dòng tiền từ 15:30) và 02:00–04:30. Restart cắt ngang job đang chạy.
- Chạy bằng user sở hữu mã nguồn, trong **một** phiên shell vì các bước dùng chung biến và hàm.

**1. Biến và hàm.** Giá trị dưới đây là của máy đang chạy; máy khác thì sửa hai dòng đầu.

```bash
APP_DIR=/home/sysadmin/vietlens
DB_PORT=5432
cd "$APP_DIR"; umask 077
ADMIN_URL=$(sed -n 's/^INGEST_DATABASE_URL=//p' .env.pipeline | tr -d "\"'")
DB_NAME=$(sed 's#?.*##; s#.*/##' <<<"$ADMIN_URL"); echo "database: $DB_NAME"
adm() { psql "$ADMIN_URL" -v ON_ERROR_STOP=1 "$@"; }
# role mà tiến trình của unit đang thật sự dùng (không in mật khẩu)
role_of() {
  sudo cat "/proc/$(systemctl show -p MainPID --value "$1")/environ" | tr '\0' '\n' \
    | sed -n 's#^\([A-Z_]*DATABASE_URL\)=.\{0,1\}postgres[a-z]*://\([^:]*\):.*#\1 = \2#p'
}
```

**2. Kiểm trước.** Dừng lại nếu một role đã có `rolcanlogin = t`: có chỗ khác đang dùng mật khẩu của nó.

```bash
adm -c "SELECT rolname, rolcanlogin, rolsuper FROM pg_roles WHERE rolname ~ '^hm_' ORDER BY 1"
adm -tAc "SELECT max(name) FROM public.hm_migrations"        # từ 0020 trở lên
adm -tAc "SELECT has_database_privilege('hm_ingest', current_database(), 'CONNECT'),
                 has_database_privilege('hm_analytics', current_database(), 'CONNECT'),
                 has_database_privilege('hm_analytics', current_database(), 'TEMP')"     # t|t|t
for u in web gateway alerter ingest-schedule analytics-watch; do echo "vietlens-$u: $(role_of vietlens-$u)"; done
```

**3. Đặt mật khẩu và tạo hai file mới.** Service đang chạy chưa bị ảnh hưởng.

```bash
for s in ingest analytics; do
  pw=$(openssl rand -hex 24)
  echo "ALTER ROLE hm_$s LOGIN PASSWORD '$pw'" | adm -q
  echo "${s^^}_DATABASE_URL=postgres://hm_$s:$pw@127.0.0.1:$DB_PORT/$DB_NAME?sslmode=disable" > ".env.$s"
done; unset pw
grep -E '^(VCI_|HM_INGEST_|DNSE_)' .env.pipeline >> .env.ingest
grep -E '^(HM_LLM_|HM_MODEL_PARAMS|ANTHROPIC_)' .env.pipeline >> .env.analytics
ls -l .env.ingest .env.analytics                             # -rw-------
# tên biến chưa chuyển sang file nào: chỉ được còn DATABASE_URL, còn tên khác thì chép tay
names() { sed -n 's/^\([A-Z_0-9]*\)=.*/\1/p' "$@" | sort -u; }
comm -23 <(names .env.pipeline) <(names .env.ingest .env.analytics)
```

**4. Thử role mới khi service cũ vẫn chạy.** Lệnh đọc `app.sessions` **phải** báo `permission denied`.

```bash
for s in ingest analytics; do
  url=$(sed -n 's/^[A-Z]*_DATABASE_URL=//p' ".env.$s")
  psql "$url" -tAc "SELECT current_user, current_setting('is_superuser')"      # hm_...|off
  psql "$url" -tAc "SELECT count(*) FROM app.sessions"                         # ERROR: permission denied
done; unset url
adm -c "SELECT id, job, started_at FROM mkt.ingestion_runs WHERE status = 'running' AND started_at > now() - interval '6 hours'"
```

Không có job nào đang chạy thì chạy thử một job ghi thật của mỗi bên (ghi đè cùng dữ liệu, không hại):

```bash
(set -a; . ./.env.ingest; set +a; cd services/py/ingest && uv run hm-ingest run symbols); echo "exit $?"
(set -a; . ./.env.analytics; set +a; cd services/py/analytics && uv run hm-analytics run daily); echo "exit $?"
```

Cả hai phải `exit 0`. Lỗi `password authentication failed` hoặc `no pg_hba.conf entry` thì sửa
`pg_hba.conf` trước; lỗi `permission denied for table` thì dừng ở đây, service cũ vẫn nguyên.

**5. Chuyển từng unit.** Làm `ingest`, kiểm đạt rồi mới làm `analytics`.

```bash
move_unit() {   # move_unit <unit> <file env>
  sudo mkdir -p "/etc/systemd/system/$1.service.d"
  printf '[Service]\nEnvironmentFile=\nEnvironmentFile=%s/%s\n' "$APP_DIR" "$2" \
    | sudo tee "/etc/systemd/system/$1.service.d/db-role.conf" >/dev/null
  sudo systemctl daemon-reload
  sudo systemctl restart "$1"; sleep 5
  systemctl is-active "$1"; role_of "$1"
  sudo journalctl -u "$1" --since '-1 min' --no-pager -o cat | tail -5
}

move_unit vietlens-ingest-schedule .env.ingest               # active, INGEST_DATABASE_URL = hm_ingest
move_unit vietlens-analytics-watch .env.analytics            # active, ANALYTICS_DATABASE_URL = hm_analytics
```

Kết nối chỉ mở khi có việc (analytics hỏi DB mỗi 120 giây, ingest khi tới giờ job), nên
`pg_stat_activity` trống lúc rảnh là bình thường; xem lại trong giờ job:

```bash
adm -c "SELECT usename, state, count(*) FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1, 2 ORDER BY 1"
```

Sau một ngày giao dịch, cả hai lệnh sau phải không có dòng lỗi:

```bash
adm -c "SELECT job, status, left(error, 120) AS error FROM mkt.ingestion_runs WHERE started_at > now() - interval '1 day' AND error IS NOT NULL"
sudo journalctl -u vietlens-ingest-schedule -u vietlens-analytics-watch --since '-1 day' --no-pager | grep -iE 'permission denied|authentication failed'
```

**Quay lui** (từng unit; không cần đổi gì trong database):

```bash
U=vietlens-ingest-schedule                                   # hoặc vietlens-analytics-watch
sudo rm "/etc/systemd/system/$U.service.d/db-role.conf"
sudo systemctl daemon-reload && sudo systemctl restart "$U"; role_of "$U"
```

**6. Dọn**, chỉ sau khi đã ổn một ngày giao dịch. Xoá file này rồi thì không quay lui bằng cách trên được nữa.

```bash
rm .env.pipeline
```

**7. Gateway và alerter**, nếu bước 2 cho thấy chúng còn dùng role quản trị. Điều kiện:

- Đã áp migration tới 0024 (alerter cần quyền sequence của 0021).
- Gateway đã build lại từ mã có 0023: bản cũ không khai chủ job cho RLS, chạy bằng `hm_gateway` thì
  trang backtest tự chọn không thấy job và không tạo được job.

```bash
switch_role() {   # switch_role <tên> <biến> [unit]; lỗi trước khi restart thì service cũ vẫn chạy
  local pw unit=${3:-vietlens-$1}; pw=$(openssl rand -hex 24)
  [ -e ".env.$1.bak" ] || cp -p ".env.$1" ".env.$1.bak" || return 1   # chạy lại không đè bản gốc
  echo "ALTER ROLE hm_$1 LOGIN PASSWORD '$pw'" | adm -q || return 1
  sed -i "s#^\($2=.\{0,1\}\)postgres[a-z]*://[^@]*@#\1postgres://hm_$1:$pw@#" ".env.$1" || return 1
  sudo systemctl restart "$unit"; sleep 5
  systemctl is-active "$unit"; role_of "$unit"
  sudo journalctl -u "$unit" --since '-1 min' --no-pager -o cat | tail -5
}

switch_role gateway DATABASE_URL                             # rồi mở web: bảng giá, trang mã, backtest
switch_role alerter ALERTER_DATABASE_URL
```

Quay lui: `mv .env.gateway.bak .env.gateway && sudo systemctl restart vietlens-gateway` (alerter tương tự).
Ổn rồi thì xoá các file `.bak` vì chúng còn mật khẩu quản trị. Nếu bật `ingest-rt`, làm y như vậy với
`switch_role rt RT_DATABASE_URL vietlens-ingest-rt`.

## Vận hành và sao lưu

```bash
systemctl status vietlens-web vietlens-mailpit
journalctl -u vietlens-web -f
sudo -u postgres pg_dump -p 5433 -Fc vietlens > /var/backups/vietlens-$(date +%F).dump
```

- Giữ `pgdata` của cụm 5433 trong backup định kỳ.
- Theo dõi dung lượng đĩa: image build, log và `node_modules` chiếm chỗ nhanh trên VPS nhỏ.
- Nếu dùng swap, kiểm tra `free -h` sau khi chạy lâu.

## Bảo mật

- Không commit `.env.runtime`, `.dbpw` hay bất kỳ file chứa mật khẩu.
- Database và Mailpit chỉ nghe `127.0.0.1`; không mở cổng 5433/1025/8025 ra ngoài.
- Không tạo tài khoản demo trên site công khai; đã lỡ tạo thì khóa hoặc xóa theo mục 4.
- `BETTER_AUTH_SECRET`, `HM_INTERNAL_SECRET` và `HM_WS_SECRET` mỗi giá trị ≥ 32 ký tự; đổi cả ba khi nghi ngờ lộ.
- Giữ `limit_req` ở nginx và cân nhắc giới hạn số request đăng nhập.
- Cấp chứng chỉ HTTPS trước khi cho người dùng đăng nhập thật.

## Ghi chú

- `HM_MARKET_SOURCE=snapshot` dùng dữ liệu đóng gói sẵn; đổi sang `gateway` sau khi dựng Go gateway để đọc dữ liệu thật.
- Gateway, scheduler ingest/analytics và `ingest-rt` DNSE là các service riêng trong `infra/vps/`; xem mục "Dữ liệu thật" ở trên.
- File `compose.yaml` chỉ dành cho một máy Docker đơn giản; nó không thay thế hướng dẫn native này.
