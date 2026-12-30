#!/usr/bin/env bash
# Runs ON THE VPS as root (deploy.sh calls it). Idempotent: safe to re-run on every deploy.
#   bash /opt/horsemoon/app/infra/prod/setup.sh <web-tailscale-ip>
set -euo pipefail

WEB_IP="${1:?usage: setup.sh <web-tailscale-ip>}"
ROOT=/opt/horsemoon
APP=$ROOT/app
ENV=$ROOT/.env
COMPOSE=(docker compose -f "$APP/infra/prod/docker-compose.yml" --env-file "$ENV")
UNITS=(hm-gateway hm-ingest-rt hm-alerter hm-ingest-schedule hm-analytics-watch hm-analytics-worker)

log() { printf '\n== %s\n' "$*"; }

log "service user"
id horsemoon >/dev/null 2>&1 || useradd --system --home "$ROOT" --shell /usr/sbin/nologin horsemoon

log "uv"
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin INSTALLER_NO_MODIFY_PATH=1 sh

log "env file"
if [[ ! -f $ENV ]]; then
  cp "$APP/infra/prod/env.example" "$ENV"
  for v in POSTGRES_PASSWORD GATEWAY_DB_PASSWORD INGEST_DB_PASSWORD WEB_DB_PASSWORD \
           ANALYTICS_DB_PASSWORD RT_DB_PASSWORD ALERTER_DB_PASSWORD HM_INTERNAL_SECRET \
           HM_WS_SECRET REDIS_PASSWORD; do
    sed -i "s/@@$v@@/$(openssl rand -hex 24)/g" "$ENV"
  done
  echo "created $ENV with fresh passwords"
fi
if ! grep -q '^HM_WS_SECRET=' "$ENV"; then
  printf '\nHM_WS_SECRET=%s\n' "$(openssl rand -hex 24)" >> "$ENV"
fi
sed -i "s#^HM_AUTH_JWKS_URL=.*#HM_AUTH_JWKS_URL=http://$WEB_IP:3000/api/auth/jwks#; s/@@WEB_TAILSCALE_IP@@/$WEB_IP/g" "$ENV"
# Optional secrets handed over by deploy.sh (KEY=VALUE lines); fill only the ones still empty.
if [[ -f $ROOT/.handover ]]; then
  while IFS='=' read -r k v; do
    [[ -n $k && -n $v ]] && grep -q "^$k=$" "$ENV" && sed -i "s#^$k=\$#$k=$v#" "$ENV"
  done < "$ROOT/.handover"
  rm -f "$ROOT/.handover"
fi
# Existing installs predate REDIS_PASSWORD: add one and point REDIS_URL at it.
if ! grep -q '^REDIS_PASSWORD=' "$ENV"; then
  rp=$(openssl rand -hex 24)
  printf '\nREDIS_PASSWORD=%s\n' "$rp" >> "$ENV"
  sed -i "s#^REDIS_URL=.*#REDIS_URL=redis://:$rp@127.0.0.1:6379/0#" "$ENV"
else
  rp=$(grep '^REDIS_PASSWORD=' "$ENV" | cut -d= -f2-)
  if [ -z "$rp" ]; then
    rp=$(openssl rand -hex 24)
    sed -i "s#^REDIS_PASSWORD=.*#REDIS_PASSWORD=$rp#" "$ENV"
  fi
  grep -q '^REDIS_URL=redis://:[^@]*@' "$ENV" || \
    sed -i "s#^REDIS_URL=.*#REDIS_URL=redis://:$rp@127.0.0.1:6379/0#" "$ENV"
fi
chown root:root "$ENV"; chmod 600 "$ENV"
set -a; . "$ENV"; set +a

# One env file per service (ADR 0002): each unit gets its own DB role and keys, never the admin
# password. systemd reads EnvironmentFile as root, so the horsemoon user needs no access.
unit_env() {
  local out=$ROOT/.env.$1 IFS='|'
  shift
  (umask 077; grep -E "^($*)=" "$ENV" > "$out.new")
  mv -f "$out.new" "$out"
}
log "env file per service"
unit_env gateway GATEWAY_DATABASE_URL REDIS_URL HM_INTERNAL_SECRET HM_WS_SECRET HM_AUTH_JWKS_URL HM_AUTH_ISSUER HM_GATEWAY_ADDR HM_REALTIME
unit_env rt RT_DATABASE_URL REDIS_URL DNSE_API_KEY DNSE_API_SECRET RT_MAX_CONNS RT_PER_CONN RT_REST_RPS
unit_env alerter ALERTER_DATABASE_URL REDIS_URL SMTP_URL MAIL_FROM HM_ALERTER_POLL TELEGRAM_BOT_TOKEN
unit_env ingest INGEST_DATABASE_URL VCI_MAX_RPS VCI_IQ_MAX_RPS HM_INGEST_CONCURRENCY DNSE_API_KEY DNSE_API_SECRET
unit_env analytics ANALYTICS_DATABASE_URL HM_LLM_ENABLED ANTHROPIC_API_KEY HM_MODEL_PARAMS

# ufw must be enabled with a deny-by-default policy; the allow rules below only
# carve out the tailscale interface. Without this, Postgres, Mailpit and the
# gateway listen on every interface (host networking).
log "firewall: default deny, data ports only on tailscale0"
if ! command -v ufw >/dev/null 2>&1; then
  log "ufw is required to protect the host-networked data services"
  exit 1
fi
ufw allow 22/tcp >/dev/null 2>&1 || true
ufw default deny incoming >/dev/null
ufw --force enable >/dev/null
for p in 5432 8081 8025 1025; do ufw allow in on tailscale0 to any port "$p" proto tcp >/dev/null; done

log "postgres, redis, mailpit"
"${COMPOSE[@]}" up -d --wait

psql_root() { "${COMPOSE[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"; }

log "migrations"
psql_root -c "CREATE TABLE IF NOT EXISTS public.hm_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
for f in "$APP"/db/migrations/*.sql; do
  name=$(basename "$f")
  if [[ -z $(psql_root -tAc "SELECT 1 FROM public.hm_migrations WHERE name = '$name'") ]]; then
    echo "apply $name"
    { sed '/-- +goose Down/,$d' "$f"; echo "INSERT INTO public.hm_migrations(name) VALUES ('$name');"; } \
      | psql_root --single-transaction
  fi
done

log "role passwords"
psql_root <<SQL
ALTER ROLE hm_gateway LOGIN PASSWORD '$GATEWAY_DB_PASSWORD';
ALTER ROLE hm_ingest LOGIN PASSWORD '$INGEST_DB_PASSWORD';
ALTER ROLE hm_web LOGIN PASSWORD '$WEB_DB_PASSWORD';
ALTER ROLE hm_analytics LOGIN PASSWORD '$ANALYTICS_DB_PASSWORD';
ALTER ROLE hm_rt LOGIN PASSWORD '$RT_DB_PASSWORD';
ALTER ROLE hm_alerter LOGIN PASSWORD '$ALERTER_DB_PASSWORD';
SQL

log "python env"
(cd "$APP" && UV_PYTHON_PREFERENCE=only-system uv sync --frozen --no-dev --python /usr/bin/python3 -q)

log "systemd units"
install -m 644 "$APP"/infra/prod/systemd/* /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q "${UNITS[@]}" hm-factors-maintain.timer
systemctl restart "${UNITS[@]}"
systemctl start hm-factors-maintain.timer

sleep 5
systemctl --no-pager --plain list-units 'hm-*' | head -20
