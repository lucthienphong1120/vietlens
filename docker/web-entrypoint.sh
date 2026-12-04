#!/usr/bin/env bash
# Applies db/migrations once each (same bookkeeping as infra/prod/setup.sh), then starts the web server.
set -euo pipefail

db_url="${WEB_DATABASE_URL:?WEB_DATABASE_URL is required}"

echo "waiting for postgres"
until pg_isready -d "$db_url" -q; do sleep 2; done

echo "applying migrations"
psql "$db_url" -v ON_ERROR_STOP=1 -q \
  -c "CREATE TABLE IF NOT EXISTS public.hm_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
for f in /app/db/migrations/*.sql; do
  name="$(basename "$f")"
  if [ -z "$(psql "$db_url" -tAc "SELECT 1 FROM public.hm_migrations WHERE name = '$name'")" ]; then
    echo "  $name"
    { sed '/-- +goose Down/,$d' "$f"; printf "\nINSERT INTO public.hm_migrations(name) VALUES ('%s');\n" "$name"; } \
      | psql "$db_url" -v ON_ERROR_STOP=1 --single-transaction -q
  fi
done

if [ -n "${DEMO_EMAIL:-}" ] && [ -n "${DEMO_PASSWORD:-}" ]; then
  node /app/apps/web/scripts/seed-demo.mjs || echo "demo seed failed; continuing without it"
fi

exec node server.mjs
