#!/usr/bin/env bash
# Nivida: install a new release on a server set up with deploy/setup.sh. Run from the unpacked NEW release:
#   sudo bash deploy/update.sh
# Backs up first, keeps the previous version, and switches back automatically if the new one fails to start.
set -euo pipefail

APP=/opt/nivida
DATA=$APP/data
PREV=/opt/nivida-previous
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEST_MODE="${NIVIDA_SETUP_TEST:-0}"
say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mUpdate stopped: %s\033[0m\n' "$*" >&2; exit 1; }
trap 'printf "\n\033[31mUpdate stopped: the step above failed (see its message). Nothing after it was changed.\033[0m\n" >&2' ERR

[ "$(id -u)" -eq 0 ] || fail "run it with sudo:  sudo bash deploy/update.sh"
[ -f /etc/nivida.env ] && [ -d "$DATA" ] || fail "this server is not set up yet: run deploy/setup.sh first."
[ -f "$SRC/src/server.js" ] || fail "run this from the unpacked new release."
[ "$(cd "$SRC" && pwd -P)" != "$(cd "$APP" && pwd -P)" ] || fail "unpack the new release somewhere else (e.g. ~/nivida-release) and run it from there."

restart() {
  if [ "$TEST_MODE" = 1 ]; then
    pkill -f "$APP/src/server.js" 2>/dev/null || true; sleep 1
    ( set -a; . /etc/nivida.env; set +a; export NIVIDA_DATA_DIR=$DATA; cd "$APP"; exec runuser -u nivida -- node --disable-warning=ExperimentalWarning "$APP/src/server.js" ) >>/var/log/nivida-test.log 2>&1 &
  else systemctl restart nivida; fi
}
healthy() { for _ in $(seq 1 30); do curl -fsS --max-time 2 http://127.0.0.1:3000/healthz >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }

say "1/4 Backup"
(cd "$APP" && runuser -u nivida -- env NIVIDA_DATA_DIR="$DATA" node --disable-warning=ExperimentalWarning scripts/backup.js)
say "2/4 Keeping the current version in $PREV"
rm -rf "$PREV" && mkdir -p "$PREV"
tar -C "$APP" --exclude=./data -cf - . | tar -C "$PREV" -xf -
say "3/4 Installing the new version"
find "$APP" -mindepth 1 -maxdepth 1 ! -name data -exec rm -rf {} +
tar -C "$SRC" --exclude=./data --exclude=./node_modules --exclude=./release --exclude=./.git --exclude=./.github --exclude=./.claude -cf - . | tar -C "$APP" -xf -
(cd "$APP" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)
chown -R root:root "$APP" && chown -R nivida:nivida "$DATA"
[ "$TEST_MODE" = 1 ] || { install -m 644 "$APP/deploy/nivida.service" /etc/systemd/system/nivida.service; systemctl daemon-reload; }
install -m 644 "$APP/deploy/backup.cron" /etc/cron.d/nivida
say "4/4 Restarting"
restart
if healthy; then echo "Updated: Nivida is running the new version (previous kept in $PREV)."; exit 0; fi
echo "The new version did not start. Switching back..." >&2
[ "$TEST_MODE" = 1 ] && tail -20 /var/log/nivida-test.log >&2 || journalctl -u nivida -n 30 --no-pager >&2 || true
find "$APP" -mindepth 1 -maxdepth 1 ! -name data -exec rm -rf {} +
tar -C "$PREV" -cf - . | tar -C "$APP" -xf -
chown -R root:root "$APP" && chown -R nivida:nivida "$DATA"
restart
healthy && fail "the new version failed to start, so the previous version is running again (log above)." || fail "neither version started: check journalctl -u nivida and restore the latest backup from $DATA/backups (GO-LIVE.md, Backups)."
