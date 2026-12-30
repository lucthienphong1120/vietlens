#!/usr/bin/env bash
# Applies db/migrations once each (same bookkeeping as infra/prod/setup.sh), then starts the web server.
set -euo pipefail

migrate_url="${MIGRATE_DATABASE_URL:-${WEB_DATABASE_URL:?WEB_DATABASE_URL is required}}"

echo "waiting for postgres"
until pg_isready -d "$migrate_url" -q; do sleep 2; done

echo "applying migrations"
psql "$migrate_url" -v ON_ERROR_STOP=1 -q \
  -c "CREATE TABLE IF NOT EXISTS public.hm_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
for f in /app/db/migrations/*.sql; do
  name="$(basename "$f")"
  if [ -z "$(psql "$migrate_url" -tAc "SELECT 1 FROM public.hm_migrations WHERE name = '$name'")" ]; then
    echo "  $name"
    { sed '/-- +goose Down/,$d' "$f"; printf "\nINSERT INTO public.hm_migrations(name) VALUES ('%s');\n" "$name"; } \
      | psql "$migrate_url" -v ON_ERROR_STOP=1 --single-transaction -q
  fi
done

if [ -n "${WEB_DB_PASSWORD:-}" ]; then
  psql "$migrate_url" -v ON_ERROR_STOP=1 -q -v pw="$WEB_DB_PASSWORD" <<'SQL'
ALTER ROLE hm_web LOGIN PASSWORD :'pw';
SQL
fi

# Does nothing in production unless DEMO_ALLOW_PRODUCTION=1 (see seed-demo.mjs).
if [ -n "${DEMO_EMAIL:-}" ]; then
  node /app/apps/web/scripts/seed-demo.mjs || echo "demo seed failed; continuing without it"
fi

if [ "${PUSH_WORKER:-}" = "1" ]; then
  node /app/apps/web/scripts/push-worker.mjs &
  echo "push worker started"
fi

# The long-running app must not inherit the migration role's credentials.
unset MIGRATE_DATABASE_URL WEB_DB_PASSWORD
exec node server.mjs
