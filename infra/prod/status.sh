#!/usr/bin/env bash
# Runs ON THE MAC: one-screen status of the VPS backend.
#   infra/prod/status.sh            snapshot
#   infra/prod/status.sh -f         follow the initial backfill log
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[[ -z ${HM_VPS:-} && -f infra/.env ]] && HM_VPS=$(sed -n 's/^HM_VPS=//p' infra/.env | tail -1)
VPS="${HM_VPS:?set HM_VPS (ssh target of the VPS) in the env or infra/.env}"

if [[ ${1:-} == -f ]]; then
  exec ssh -t "$VPS" 'journalctl -u hm-backfill -f -o cat | grep --line-buffered -v "HTTP Request"'
fi

ssh "$VPS" bash -s <<'EOF'
echo "== services"
systemctl --no-pager --plain list-units 'hm-*' --all | grep -E '^hm-' | awk '{printf "  %-28s %s/%s\n", $1, $3, $4}'
echo
echo "== initial backfill"
if systemctl is-active -q hm-backfill; then
  echo "  running since $(systemctl show hm-backfill -p ActiveEnterTimestamp --value)"
  journalctl -u hm-backfill --no-pager -o cat | grep -v 'HTTP Request' | tail -3 | sed 's/^/  /'
else
  echo "  $(systemctl show hm-backfill -p Result --value 2>/dev/null || echo 'not running') (finished or never started)"
fi
echo
echo "== errors in the last hour"
journalctl -u 'hm-*' --since '-1h' -p err --no-pager -o cat | tail -5 | sed 's/^/  /'
echo
echo "== machine"
echo "  $(uptime | sed 's/.*load/load/')"
free -h | awk 'NR==2{print "  RAM used " $3 " of " $2}'
df -h / | awk 'NR==2{print "  disk used " $3 " of " $2}'
docker ps --format '  {{.Names}}  {{.Status}}'
EOF
