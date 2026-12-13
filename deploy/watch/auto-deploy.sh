#!/usr/bin/env bash
# Runs on Arena 21 from a timer: when the production repo's main moves, back up, update, build, restart and check.
# A version that does not come up is rolled back and not tried again. See deploy/README.md.
set -uo pipefail
APP=${APP:-/home/dead/chitragupta}
BACKUPS=${BACKUPS:-/home/dead/chitragupta-backups}
REPO=${REPO:-https://github.com/VishalGopu/jarvis-shop.git}
PORT=${PORT:-3100}
STATE=$HOME/.local/state/chitragupta-watch
mkdir -p "$STATE" "$BACKUPS"
exec 9>"$STATE/deploy.lock"; flock -n 9 || exit 0
cd "$APP" || exit 1
say() { echo "auto-deploy: $*"; }

git fetch -q "$REPO" main || { say "could not fetch"; exit 0; }
new=$(git rev-parse FETCH_HEAD); old=$(git rev-parse HEAD)
[ "$new" = "$old" ] && exit 0
[ "$(cat "$STATE/failed" 2>/dev/null)" = "$new" ] && exit 0
[ -z "$(git status --porcelain --untracked-files=no)" ] || { say "tracked files were edited here; not updating"; exit 1; }
git merge-base --is-ancestor "$old" "$new" || { say "$new is not a fast-forward of $old; not updating"; exit 1; }

build() {   # the site keeps serving the old files until the new ones are complete
  npm ci --omit=dev --no-audit --no-fund && (cd web && npm ci --no-audit --no-fund && rm -rf dist.new && npm run build -- --outDir dist.new --emptyOutDir) &&
    rm -rf web/dist.old && { [ ! -d web/dist ] || mv web/dist web/dist.old; } && mv web/dist.new web/dist
}
restart() {   # systemd brings it back; SIGTERM saves shop data first
  local was pid; was=$(systemctl show chitragupta -p MainPID --value); [ "$was" -gt 0 ] && kill -TERM "$was"
  for _ in $(seq 45); do
    sleep 2; pid=$(systemctl show chitragupta -p MainPID --value)
    [ "$pid" -gt 0 ] && [ "$pid" != "$was" ] && curl -fsS -m 3 "localhost:$PORT/api/health" >/dev/null 2>&1 && return 0
  done
  return 1
}

umask 077; t=$(date +%Y%m%d-%H%M%S)
docker compose --env-file .env -f deploy/postgres.yml exec -T db pg_dump -U chitragupta chitragupta > "$BACKUPS/auto-db-$t.sql" || { say "database backup failed; not updating"; exit 1; }
tar czf "$BACKUPS/auto-files-$t.tgz" data .env || { say "file backup failed; not updating"; exit 1; }
ls -t "$BACKUPS"/auto-db-*.sql | tail -n +21 | xargs -r rm; ls -t "$BACKUPS"/auto-files-*.tgz | tail -n +21 | xargs -r rm

say "updating ${old:0:7} -> ${new:0:7}"
git merge -q --ff-only "$new" || exit 1
if build && restart; then say "now running ${new:0:7}"; exit 0; fi
say "${new:0:7} failed; going back to ${old:0:7}"
echo "$new" > "$STATE/failed"
git reset -q --keep "$old" && build && restart && say "rolled back" || say "ROLLBACK FAILED: look at the service"
exit 1
