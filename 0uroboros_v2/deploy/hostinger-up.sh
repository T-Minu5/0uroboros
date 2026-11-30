#!/usr/bin/env bash
# One-shot Hostinger deploy (Part 4 quick playtest path).
# Usage: ./deploy/hostinger-up.sh [root@IP]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VPS="${1:-root@179.236.68.191}"
cd "$ROOT"

echo "==> Ensuring remote folders / Node / service exist on $VPS"
ssh -o ConnectTimeout=20 "$VPS" bash -s <<'REMOTE'
set -euo pipefail
if ! command -v node >/dev/null 2>&1; then
  apt update
  apt install -y nginx ufw rsync sqlite3 curl
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt install -y nodejs
fi
id ouroboros >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin ouroboros
mkdir -p /opt/0uroboros/server/dist/server /var/lib/0uroboros /var/www/0uroboros/site /etc/0uroboros
chown -R ouroboros:ouroboros /opt/0uroboros /var/lib/0uroboros
if [ ! -f /etc/0uroboros/server.env ]; then
  cat >/etc/0uroboros/server.env <<'ENV'
PORT=8787
HOST=0.0.0.0
OUROBOROS_DB=/var/lib/0uroboros/ouroboros.sqlite
OUROBOROS_TRUST_PROXY=off
OUROBOROS_DEV_LOGIN=off
ENV
  chmod 600 /etc/0uroboros/server.env
fi
if [ ! -f /etc/systemd/system/0uroboros.service ]; then
  cat >/etc/systemd/system/0uroboros.service <<'UNIT'
[Unit]
Description=0uroboros game server
After=network.target

[Service]
User=ouroboros
WorkingDirectory=/opt/0uroboros/server
EnvironmentFile=/etc/0uroboros/server.env
ExecStart=/usr/bin/node dist/server/main.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable 0uroboros
fi
# ws + zod next to the bundle (idempotent)
if [ ! -d /opt/0uroboros/server/node_modules/ws ]; then
  cd /opt/0uroboros/server
  sudo -u ouroboros npm init -y >/dev/null
  sudo -u ouroboros npm install --omit=dev ws@8.22.0 zod@4.6.5
fi
# nginx root → site (best-effort)
if [ -f /etc/nginx/sites-available/default ]; then
  sed -i 's#root /var/www/html;#root /var/www/0uroboros/site;#' /etc/nginx/sites-available/default || true
  nginx -t && systemctl reload nginx || true
fi
# firewall: ssh + http + game port
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH || true
  ufw allow 80 || true
  ufw allow 8787 || true
  ufw --force enable || true
fi
REMOTE

RELEASE_DIR="${OUROBOROS_RELEASE_DIR:-}"
if [ -z "$RELEASE_DIR" ]; then
  echo "==> Building and verifying one production release"
  npm run release:build
  RELEASE_ID="$(node -p "JSON.parse(require('fs').readFileSync('dist/site/release.json','utf8')).releaseId")"
  RELEASE_DIR="$ROOT/dist/releases/$RELEASE_ID"
fi
MANIFEST="$RELEASE_DIR/release.json"
test -f "$MANIFEST" || { echo "Missing release manifest: $MANIFEST" >&2; exit 1; }
RELEASE_ID="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).releaseId" "$MANIFEST")"
PACK_HASH="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).pack.hash" "$MANIFEST")"
DIRTY="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).dirty" "$MANIFEST")"
SERVER_URL="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).serverUrl" "$MANIFEST")"
test "$DIRTY" = "false" || { echo "Refusing to deploy dirty release $RELEASE_ID." >&2; exit 1; }
test "$SERVER_URL" = "wss://api.0uroboros.net" || { echo "Release has unsafe server URL: $SERVER_URL" >&2; exit 1; }
test -f "$RELEASE_DIR/server/main.mjs" -a -f "$RELEASE_DIR/site/index.html" || { echo "Release $RELEASE_ID is incomplete." >&2; exit 1; }

echo "==> Uploading immutable release $RELEASE_ID"
ssh "$VPS" bash -s -- "$RELEASE_ID" <<'REMOTE'
set -euo pipefail
release_id="$1"
server_target="/opt/0uroboros/releases/$release_id/server"
site_target="/var/www/0uroboros/releases/$release_id/site"
if [ ! -d "$server_target" ]; then
  previous="$(ls -dt /opt/0uroboros/releases/*/server 2>/dev/null | head -n1 || true)"
  mkdir -p "$server_target"
  [ -z "$previous" ] || cp -al "$previous/." "$server_target/"
fi
if [ ! -d "$site_target" ]; then
  previous="$(ls -dt /var/www/0uroboros/releases/*/site 2>/dev/null | head -n1 || true)"
  mkdir -p "$site_target"
  [ -z "$previous" ] || cp -al "$previous/." "$site_target/"
fi
REMOTE
rsync -av --delete "$RELEASE_DIR/server/" "$VPS:/opt/0uroboros/releases/$RELEASE_ID/server/"
rsync -av --delete "$RELEASE_DIR/site/" "$VPS:/var/www/0uroboros/releases/$RELEASE_ID/site/"

echo "==> Preflighting, activating, and health-checking $RELEASE_ID"
ssh "$VPS" bash -s -- "$RELEASE_ID" "$PACK_HASH" <<'REMOTE'
set -euo pipefail
release_id="$1"
pack_hash="$2"
server_release="/opt/0uroboros/releases/$release_id/server"
site_release="/var/www/0uroboros/releases/$release_id/site"
server_link="/opt/0uroboros/server/dist/server"
site_link="/var/www/0uroboros/site"
previous_server="$(readlink "$server_link" 2>/dev/null || true)"
previous_site="$(readlink "$site_link" 2>/dev/null || true)"

chown -R ouroboros:ouroboros "/opt/0uroboros/releases/$release_id"
ln -sfn /opt/0uroboros/server/node_modules "/opt/0uroboros/releases/$release_id/node_modules"
node --check "$server_release/main.mjs"

sudo -u ouroboros env PORT=18787 HOST=127.0.0.1 OUROBOROS_DB= OUROBOROS_AUTH=off OUROBOROS_REQUIRE_RELEASE=1 \
  node "$server_release/main.mjs" >/tmp/0uroboros-release-preflight.log 2>&1 &
probe_pid=$!
trap 'kill "$probe_pid" 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:18787/healthz >/tmp/0uroboros-release-health.json; then break; fi
  sleep 0.2
done
node -e 'const h=require("/tmp/0uroboros-release-health.json"); if(!h.ok||h.pack.hash!==process.argv[1]||h.release?.releaseId!==process.argv[2])process.exit(1)' "$pack_hash" "$release_id"
kill "$probe_pid" 2>/dev/null || true
wait "$probe_pid" 2>/dev/null || true
trap - EXIT

if [ ! -L "$server_link" ]; then mv "$server_link" "/opt/0uroboros/server/dist/server.before-releases"; fi
if [ ! -L "$site_link" ]; then mv "$site_link" "/var/www/0uroboros/site.before-releases"; fi
ln -s "$server_release" "$server_link.next"
ln -s "$site_release" "$site_link.next"
mv -Tf "$server_link.next" "$server_link"
mv -Tf "$site_link.next" "$site_link"

if ! systemctl restart 0uroboros || ! curl --retry 20 --retry-delay 1 --retry-connrefused -fsS http://127.0.0.1:8787/healthz >/tmp/0uroboros-live-health.json ||
   ! node -e 'const h=require("/tmp/0uroboros-live-health.json"); if(!h.ok||h.pack.hash!==process.argv[1]||h.release?.releaseId!==process.argv[2])process.exit(1)' "$pack_hash" "$release_id"; then
  echo "Activation failed; rolling back." >&2
  [ -n "$previous_server" ] && ln -sfn "$previous_server" "$server_link"
  [ -n "$previous_site" ] && ln -sfn "$previous_site" "$site_link"
  systemctl restart 0uroboros || true
  exit 1
fi
systemctl is-active --quiet 0uroboros
REMOTE

echo "==> Verifying public HTTPS release identity"
SITE_VERSION="$(curl -fsS https://0uroboros.net/version.json)"
API_HEALTH="$(curl -fsS https://api.0uroboros.net/healthz)"
node -e '
  const site=JSON.parse(process.argv[1]), api=JSON.parse(process.argv[2]);
  const id=process.argv[3], hash=process.argv[4];
  if(site.releaseId!==id||api.release?.releaseId!==id||site.pack?.hash!==hash||api.pack?.hash!==hash||site.server!=="wss://api.0uroboros.net") process.exit(1);
' "$SITE_VERSION" "$API_HEALTH" "$RELEASE_ID" "$PACK_HASH"
curl -fsS -o /dev/null https://0uroboros.net/
echo
echo "Deployed release $RELEASE_ID."
echo "  Site:   https://0uroboros.net/"
echo "  Health: https://api.0uroboros.net/healthz"
