#!/usr/bin/env bash
# Nivida: first-time server setup (Ubuntu 22.04 / 24.04). Run from the unpacked release folder:
#   sudo bash deploy/setup.sh ~/nivida.env
# Safe to run again (after fixing a value): it keeps the database, files and existing admin login.
set -euo pipefail

VALUES="${1:-}"
APP=/opt/nivida
DATA=$APP/data
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEST_MODE="${NIVIDA_SETUP_TEST:-0}" # 1 = inside a test container without systemd

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mSetup stopped: %s\033[0m\n' "$*" >&2; exit 1; }
trap 'printf "\n\033[31mSetup stopped: the step above failed (see its message). Fix it and run the setup again; it is safe to repeat.\033[0m\n" >&2' ERR

[ "$(id -u)" -eq 0 ] || fail "run it with sudo:  sudo bash deploy/setup.sh ~/nivida.env"
[ -n "$VALUES" ] && [ -f "$VALUES" ] || fail "give your filled-in settings file:  sudo bash deploy/setup.sh ~/nivida.env  (copy deploy/nivida.env.example to start)"
VALUES="$(cd "$(dirname "$VALUES")" && pwd)/$(basename "$VALUES")"
[ -f "$SRC/src/server.js" ] || fail "run this from the unpacked Nivida release (deploy/setup.sh inside it)."
command -v apt-get >/dev/null || fail "this script is for Ubuntu/Debian servers."
export DEBIAN_FRONTEND=noninteractive

say "1/8 Basic packages and India time zone"
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg tar tzdata cron >/dev/null
if [ "$TEST_MODE" != 1 ] && command -v timedatectl >/dev/null; then timedatectl set-timezone Asia/Kolkata; else ln -sf /usr/share/zoneinfo/Asia/Kolkata /etc/localtime; echo Asia/Kolkata >/etc/timezone; fi

say "2/8 Node.js 22"
node_ok() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; }
if ! node_ok; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
node_ok || fail "Node.js 22.13 or newer could not be installed."
echo "Node $(node -v)"

say "3/8 App files in $APP"
id nivida >/dev/null 2>&1 || useradd --system --home-dir "$APP" --shell /usr/sbin/nologin nivida
mkdir -p "$APP" "$DATA" "$DATA/backups" "$DATA/files"
if [ "$(cd "$SRC" && pwd -P)" != "$(cd "$APP" && pwd -P)" ]; then
  find "$APP" -mindepth 1 -maxdepth 1 ! -name data -exec rm -rf {} +
  tar -C "$SRC" --exclude=./data --exclude=./node_modules --exclude=./release --exclude=./.git --exclude=./.github --exclude=./.claude -cf - . | tar -C "$APP" -xf -
fi
(cd "$APP" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)
chown -R root:root "$APP"
chown -R nivida:nivida "$DATA"
chmod 750 "$DATA" "$DATA/files"

say "4/8 Checking your settings"
(cd "$APP" && node --disable-warning=ExperimentalWarning scripts/preflight.js "$VALUES") || fail "fix the settings above in $VALUES and run the setup again."
SITE="$(node "$APP/scripts/preflight.js" "$VALUES" get SITE_DOMAIN)"
ADMIN_EMAIL="$(node "$APP/scripts/preflight.js" "$VALUES" get ADMIN_EMAIL)"
grep -v '^\s*#' "$VALUES" | grep '=' >/etc/nivida.env.new
chmod 600 /etc/nivida.env.new && chown root:root /etc/nivida.env.new && mv /etc/nivida.env.new /etc/nivida.env

say "5/8 Caddy (HTTPS)"
if ! command -v caddy >/dev/null; then
  apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https >/dev/null
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' >/etc/apt/sources.list.d/caddy-stable.list
  chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi
sed "s/{{SITE_DOMAIN}}/$SITE/g" "$APP/deploy/Caddyfile.template" >/etc/caddy/Caddyfile.new
caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile >/dev/null 2>&1 || { caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile; fail "the generated Caddyfile is not valid."; }
mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile

say "6/8 Service, nightly backup, firewall"
install -m 644 "$APP/deploy/backup.cron" /etc/cron.d/nivida
start_test() { pkill -f "$APP/src/server.js" 2>/dev/null || true; ( set -a; . /etc/nivida.env; set +a; export NIVIDA_DATA_DIR=$DATA; cd "$APP"; exec runuser -u nivida -- node --disable-warning=ExperimentalWarning "$APP/src/server.js" ) >/var/log/nivida-test.log 2>&1 & }
if [ "$TEST_MODE" = 1 ]; then start_test; else
  install -m 644 "$APP/deploy/nivida.service" /etc/systemd/system/nivida.service
  systemctl daemon-reload
  systemctl enable cron >/dev/null 2>&1 || true
  systemctl restart cron >/dev/null 2>&1 || true
  systemctl enable nivida >/dev/null && systemctl restart nivida
  systemctl enable caddy >/dev/null && (systemctl reload caddy 2>/dev/null || systemctl restart caddy)
  if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && echo "Firewall: opened 80 and 443."; else echo "Firewall: not active here (open ports 80 and 443 in your provider's firewall)."; fi
fi

say "7/8 Waiting for Nivida to answer"
ok=0
for _ in $(seq 1 30); do
  if curl -fsS --max-time 2 http://127.0.0.1:3000/healthz >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if [ "$ok" != 1 ]; then
  [ "$TEST_MODE" = 1 ] && tail -20 /var/log/nivida-test.log >&2 || journalctl -u nivida -n 30 --no-pager >&2 || true
  fail "Nivida did not start (see the log above)."
fi
echo "Nivida is running."

say "8/8 First admin login"
HAS_ADMIN="$(node --disable-warning=ExperimentalWarning -e "
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync('$DATA/nivida.db', { readOnly: true });
  process.stdout.write(String(db.prepare(\"SELECT COUNT(*) AS n FROM users WHERE role = 'admin'\").get().n));" 2>/dev/null || echo 0)"
if [ "$HAS_ADMIN" = 0 ]; then
  PW="$(node -e 'process.stdout.write(require("crypto").randomBytes(12).toString("base64url"))')"
  (cd "$APP" && runuser -u nivida -- env NIVIDA_DATA_DIR="$DATA" NIVIDA_ADMIN_PASSWORD="$PW" node --disable-warning=ExperimentalWarning scripts/create-admin.js "$ADMIN_EMAIL")
  echo "Admin login: $ADMIN_EMAIL   password: $PW   (shown once — keep it safe, change it after logging in)"
else
  echo "An admin login already exists; left unchanged."
fi

if [ "$TEST_MODE" != 1 ] && curl -fsS --max-time 15 "https://$SITE/healthz" >/dev/null 2>&1; then HTTPS="https://$SITE is live with HTTPS."; else HTTPS="https://$SITE does not answer yet: point the domain's DNS (A record) to this server's IP, wait up to an hour, then open it. Caddy gets the certificate on its own."; fi
cat <<EOM

────────────────────────────────────────────────────────────
 Nivida is set up.  $HTTPS
 Admin: https://$SITE/login ($ADMIN_EMAIL)
 Next: the launch-day checks in GO-LIVE.md (step 5).
 Logs: journalctl -u nivida -f      Backups: $DATA/backups (02:30 IST nightly)
 Later releases: unpack the new release, then  sudo bash deploy/update.sh
────────────────────────────────────────────────────────────
EOM
