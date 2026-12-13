#!/usr/bin/env bash
# Run demoshop.golla.in from this laptop, with its own Postgres. See deploy/README.md.
# Keys go in deploy/local/env (git-ignored). Production is deployed separately, from the upstream main branch.
set -euo pipefail
cd "$(dirname "$0")"

HOST=demoshop.golla.in
COMPOSE=(docker compose -f compose.yml)
UNIT=shop-laptop-tunnel
say() { printf '\033[1m%s\033[0m\n' "$*"; }
running() { [ -n "$("${COMPOSE[@]}" ps -q app 2>/dev/null)" ]; }

case "${1:-help}" in
  up)      mkdir -p local; [ -f local/db.env ] || (umask 077; p=$(openssl rand -hex 24); printf 'POSTGRES_PASSWORD=%s\nDATABASE_URL=postgres://chitragupta:%s@db:5432/chitragupta\n' "$p" "$p" > local/db.env)
           "${COMPOSE[@]}" up -d --build; say "Running on http://localhost:3100" ;;
  down)    "${COMPOSE[@]}" down ;;
  logs)    "${COMPOSE[@]}" logs -f --tail=100 app ;;
  status)
    running && say "app: running" || say "app: stopped"
    curl -fsS localhost:3100/api/health 2>/dev/null && echo || echo "  (no answer on :3100)"
    systemctl --user is-active "$UNIT" 2>/dev/null | sed 's/^/tunnel: /' || true
    echo "tunnel id file: $( [ -f .tunnel ] && cat .tunnel || echo none )" ;;
  backup)  # the database and the data folder (signing key), kept in deploy/backups/
    mkdir -p backups; umask 077; t=$(date +%Y%m%d-%H%M%S)
    "${COMPOSE[@]}" exec -T db pg_dump -U chitragupta chitragupta > "backups/laptop-db-$t.sql"
    tar czf "backups/laptop-data-$t.tgz" -C local data; say "Saved backups/laptop-db-$t.sql and laptop-data-$t.tgz" ;;

  tunnel-create)   # one-time: a NEW tunnel just for the laptop. Does not touch the arena21 tunnel or any DNS record.
    [ -f .tunnel ] && { echo "Already created: $(cat .tunnel)"; exit 0; }
    out=$(cloudflared tunnel create shop-laptop 2>&1); echo "$out"
    id=$(echo "$out" | grep -oE '[0-9a-f]{8}-[0-9a-f-]{27}' | head -1); [ -n "$id" ] || { echo "could not read the tunnel id"; exit 1; }
    echo "$id" > .tunnel
    cat > cloudflared.yml <<EOF
tunnel: $id
credentials-file: $HOME/.cloudflared/$id.json
ingress:
  - hostname: $HOST
    service: http://localhost:3100
  - service: http_status:404
EOF
    mkdir -p "$HOME/.config/systemd/user"
    cat > "$HOME/.config/systemd/user/$UNIT.service" <<EOF
[Unit]
Description=Cloudflare tunnel for $HOST (laptop)
After=network-online.target
[Service]
ExecStart=$(command -v cloudflared) --no-autoupdate tunnel --config $PWD/cloudflared.yml run
Restart=on-failure
RestartSec=5
[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    say "Tunnel shop-laptop created ($id). Nothing is routed to it yet." ;;

  publish)         # point the public name at this laptop (once), and start the tunnel
    [ -f .tunnel ] || { echo "Run './laptop.sh tunnel-create' first."; exit 1; }
    systemctl --user restart "$UNIT"; sleep 4
    systemctl --user is-active "$UNIT" >/dev/null || { echo "tunnel failed to start; DNS NOT changed"; exit 1; }
    cloudflared tunnel route dns "$(cat .tunnel)" "$HOST"       # no --overwrite: never takes a name away from something else
    say "https://$HOST now points at this laptop." ;;

  *) sed -n '2,3p' "$0"; echo "commands: up | down | logs | status | backup | tunnel-create | publish" ;;
esac
