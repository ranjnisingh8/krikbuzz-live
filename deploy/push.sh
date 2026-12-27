#!/bin/bash
# Sends the committed code and deploy/.env to the server and starts it there. Run from Git Bash:
#   bash deploy/push.sh <host> <private key file>
# The instances are replaced one after the other, so the match stays on the air.
set -euo pipefail
cd "$(dirname "$0")/.."
host="ubuntu@${1:?host}"
ssh=(ssh -i "${2:?key file}" -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=15)
[ -f deploy/.env ] || { echo "deploy/.env is missing: see deploy/env.example"; exit 1; }
[ -z "$(git status --porcelain)" ] || echo "Note: uncommitted changes are not sent."

git archive HEAD | "${ssh[@]}" "$host" 'mkdir -p /srv/krikbuzz/app && cd /srv/krikbuzz/app && find . -mindepth 1 -maxdepth 1 ! -name deploy -exec rm -rf {} + && tar x'
"${ssh[@]}" "$host" 'umask 077 && cat > /srv/krikbuzz/app/deploy/.env' < deploy/.env
"${ssh[@]}" "$host" 'cd /srv/krikbuzz/app/deploy && docker compose build --quiet app1 \
  && docker compose up -d --wait --no-build app1 && docker compose up -d --wait --no-build \
  && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile \
  && docker image prune -f >/dev/null && docker compose ps --format "table {{.Service}}\t{{.Status}}"'
