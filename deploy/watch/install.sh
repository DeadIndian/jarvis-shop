#!/usr/bin/env bash
# Install or refresh the two watchers for this user (run on Arena 21): ./deploy/watch/install.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); bin=$HOME/.local/lib/chitragupta-watch; units=$HOME/.config/systemd/user
mkdir -p "$bin" "$units"; install -m 755 "$here"/auto-deploy.sh "$here"/pr-check.sh "$bin/"
unit() {   # name, script, how often, description
  printf '[Unit]\nDescription=%s\n[Service]\nType=oneshot\nExecStart=%s\nEnvironment=PATH=%s\nTimeoutStartSec=45min\n' "$4" "$bin/$2" "/usr/local/bin:/usr/bin:/bin" > "$units/$1.service"
  printf '[Unit]\nDescription=%s\n[Timer]\nOnBootSec=2min\nOnUnitInactiveSec=%s\n[Install]\nWantedBy=timers.target\n' "$4" "$3" > "$units/$1.timer"
}
unit chitragupta-deploy auto-deploy.sh 3min "Update ChitraGupta when the production main moves"
unit chitragupta-pr-check pr-check.sh 10min "Check our open pull request to the production repo"
systemctl --user daemon-reload
systemctl --user enable --now chitragupta-deploy.timer chitragupta-pr-check.timer
