#!/usr/bin/env bash
# Runs ON THE MAC from the repo root: builds the Go services for linux/amd64, ships code to
# the VPS and runs setup.sh there.
#   infra/prod/deploy.sh
# Needs HM_VPS (ssh target, e.g. user@vps-host) in the env or in infra/.env; HM_WEB_IP is optional.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
[[ -z ${HM_VPS:-} && -f infra/.env ]] && HM_VPS=$(sed -n 's/^HM_VPS=//p' infra/.env | tail -1)
VPS="${HM_VPS:?set HM_VPS (ssh target of the VPS) in the env or infra/.env}"
WEB_IP="${HM_WEB_IP:-$(/Applications/Tailscale.app/Contents/MacOS/Tailscale ip -4 2>/dev/null | head -1)}"
[[ -n $WEB_IP ]] || { echo "Tailscale IP of this Mac not found; set HM_WEB_IP" >&2; exit 1; }
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

echo "== build Go (linux/amd64)"
(cd services/gateway && for c in api ingest-rt alerter; do
  CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags='-s -w' -o "$OUT/$c" "./cmd/$c"
done)

echo "== ship to $VPS"
ssh "$VPS" 'mkdir -p /opt/horsemoon/app /opt/horsemoon/bin'
# macOS rsync has no --chmod: copy, then make it root-owned and readable by the horsemoon user.
rsync -rltz --delete --exclude '.venv' --exclude '__pycache__' --exclude 'tests' \
  --relative pyproject.toml uv.lock services/py db/migrations infra/prod "$VPS:/opt/horsemoon/app/"
rsync -rltz "$OUT"/ "$VPS:/opt/horsemoon/bin/"
ssh "$VPS" 'chown -R root:root /opt/horsemoon/app /opt/horsemoon/bin && chmod 755 /opt/horsemoon/bin /opt/horsemoon/bin/* && find /opt/horsemoon/app -path /opt/horsemoon/app/.venv -prune -o -type d -exec chmod 755 {} + -o -type f -exec chmod 644 {} +'

# Hand over API keys from the local infra/.env (only lines with a value; filled on the VPS only if empty there).
if [[ -f infra/.env ]]; then
  grep -E '^(DNSE_API_KEY|DNSE_API_SECRET|ANTHROPIC_API_KEY)=.+' infra/.env \
    | ssh "$VPS" 'umask 077; cat > /opt/horsemoon/.handover' || true
fi

echo "== setup on VPS"
ssh "$VPS" "bash /opt/horsemoon/app/infra/prod/setup.sh $WEB_IP"
