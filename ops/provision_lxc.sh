#!/usr/bin/env bash
# provision_lxc.sh — creates/updates the draw-prd LXC on oute-server and prepares oute-draw to run in it.
#
#   ./ops/provision_lxc.sh --check   # preconditions only (changes nothing)
#   ./ops/provision_lxc.sh           # create/update the LXC, Docker, firewall, checkout and .env
#   ./ops/provision_lxc.sh --up      # pull the image and start the stack, then check it answers
#
# Idempotent: re-running keeps the LXC, the checkout and every value already in .env.
# Run from the Mac that has ssh access to the host (tailnet). Nothing here is applied by Ansible: the
# catalog (oute-catalog) says what exists, this script is how the LXC comes to exist (ADR-0012 left
# LXC creation with each app, as oute-supabase-db does).
#
# Secrets: the database password and the Google client id/secret are asked for on the terminal (no echo),
# sent over ssh on stdin (never in a command line) and written to /opt/app/.env (mode 600) inside the
# LXC. The cookie and app secrets are generated here. Nothing is printed; the vault stays the source.
#
# Isolation: an nft table INSIDE the LXC drops everything to the app's ports except from the host bridge
# address, where nginx comes from, and from the Uptime Kuma LXC, whose per-LXC port monitor (generated from
# the catalog) opens a TCP connection to the app's port. Docker on the host and the other LXCs reach LXC addresses, so the app's
# trust in the X-Forwarded-Email header depends on this (same design as backstage-prd).

set -euo pipefail

HOST="${OUTE_HOST:-oute-server}"
NAME="${LXC_NAME:-draw-prd}"
IP="${LXC_IP:-10.173.117.45}"
LXC_MEM="${LXC_MEM:-512MiB}"
HOST_GW_IP="${HOST_GW_IP:-10.173.117.1}"      # lxdbr0 address of the host (nginx connects from here)
MONITOR_IP="${MONITOR_IP:-10.173.117.31}"     # LXC uptime-kuma: its port monitor must reach ${PUBLISH_PORT:-3830}
PUBLISH_PORT="${DRAW_PUBLISH_PORT:-3830}"     # oauth2-proxy, published by the compose file
INNER_PORTS="4180, 8080"                      # the same services on the Docker side (after DNAT)
DB_HOST="${DB_HOST:-10.173.117.51}"           # oute-supabase-db
DB_PORT="${DB_PORT:-5433}"
DB_USER="${DB_USER:-app_draw_prd}"
DB_SCHEMA="${DB_SCHEMA:-draw_prd}"
PUBLIC_URL="${PUBLIC_URL:-https://draw.oute.pro}"
REPO_URL="${REPO_URL:-https://github.com/renatobardi/oute-draw}"
APP_DIR=/opt/app

MODE=provision
case "${1:-}" in
  --check) MODE=check ;;
  --up)    MODE=up ;;
  "")      ;;
  *) echo "usage: $0 [--check|--up]" >&2; exit 2 ;;
esac

SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new)
r() { ssh "${SSH_OPTS[@]}" "${HOST}" "$@"; }
x() { r "lxc exec ${NAME} -- bash -s"; }
# Same as r, but with a pseudo-terminal. `lxc init` without one hung on oute-server (idle daemon, no
# events, 13+ minutes) and finished in seconds with one, so that call goes through rt.
rt() { ssh "${SSH_OPTS[@]}" -tt "${HOST}" "$@"; }

ok()   { printf '  [ok]   %s\n' "$*"; }
warn() { printf '  [WARN] %s\n' "$*"; }
die()  { printf '  [ERROR] %s\n' "$*" >&2; exit 1; }

# Merge KEY=VALUE lines from stdin into the LXC's .env. "keep": only keys that are missing or empty.
# "set": always. The program holds no secret; the values travel on stdin.
MERGE='import os, sys
mode, path = sys.argv[1], sys.argv[2]
new = dict(l.rstrip("\n").split("=", 1) for l in sys.stdin if "=" in l)
old = open(path).readlines() if os.path.exists(path) else []
have = {l.split("=", 1)[0]: l.split("=", 1)[1].strip() for l in old if "=" in l and not l.startswith("#")}
new = {k: v for k, v in new.items() if mode == "set" or not have.get(k)}
out = [l for l in old if l.split("=", 1)[0] not in new] + [k + "=" + v + "\n" for k, v in new.items()]
open(path + ".new", "w").write("".join(out))
os.chmod(path + ".new", 0o600)
os.replace(path + ".new", path)'
env_merge() { r "lxc exec ${NAME} -- python3 -c '${MERGE}' $1 ${APP_DIR}/.env"; }   # $1 = keep|set
env_has()   { r "lxc exec ${NAME} -- grep -Eq '^$1=.+' ${APP_DIR}/.env" </dev/null 2>/dev/null; }

# A value goes into an env file read by Docker Compose: refuse what it would reinterpret.
safe() { case "$1" in ''|*[[:space:]\$\"\'\#\\]*) return 1 ;; esac; }
ask() { # <label> <secret:1|0> -> value on stdout
  local v
  [ -t 0 ] || die "$1 is missing and there is no terminal to ask on"
  if [ "$2" = 1 ]; then read -rsp "  $1: " v </dev/tty; echo >&2; else read -rp "  $1: " v </dev/tty; fi
  safe "${v}" || die "$1 is empty or has a space or one of \$ \" ' # \\"
  printf '%s' "${v}"
}

echo ">> Pre-checks"
r true 2>/dev/null || die "no ssh to '${HOST}'"
ok "ssh ${HOST}"
EXISTS=0; r "lxc info ${NAME} >/dev/null 2>&1" && EXISTS=1
if [ "${EXISTS}" -eq 0 ]; then
  r "lxc list -c n4 -f csv | grep '${IP} '" >/dev/null 2>&1 && die "IP ${IP} already used by another LXC"
  ok "IP ${IP} free; LXC ${NAME} does not exist yet (will be created)"
else
  ok "LXC ${NAME} already exists (will be updated)"
fi
if [ "${MODE}" = check ]; then
  r "lxc list -c n4 -f csv | grep -q '^oute-supabase-db,'" && ok "oute-supabase-db is there (database host ${DB_HOST})" || warn "no LXC oute-supabase-db"
  AVAIL="$(r "free -m | awk '/^Mem:/{print \$7}'")"
  ok "available host RAM: ${AVAIL} MiB (the LXC is capped at ${LXC_MEM})"
  echo ">> --check done; nothing changed."; exit 0
fi

if [ "${MODE}" = up ]; then
  echo ">> Starting the stack"
  for k in DRAW_DATABASE_URL DRAW_SECRET DRAW_ADMIN_EMAILS OAUTH2_PROXY_CLIENT_ID OAUTH2_PROXY_CLIENT_SECRET OAUTH2_PROXY_COOKIE_SECRET; do
    env_has "${k}" || die "${k} is empty in ${APP_DIR}/.env: run ./ops/provision_lxc.sh first"
  done
  r "lxc exec ${NAME} -- test -s ${APP_DIR}/emails.txt" </dev/null || die "${APP_DIR}/emails.txt is empty: nobody could sign in"
  if ! r "lxc exec ${NAME} -- bash -c 'cd ${APP_DIR} && docker compose -f deploy/compose.yaml --env-file .env pull --quiet'" </dev/null; then
    die "could not pull the image. If the GHCR package is private, make it public or run 'docker login ghcr.io' in the LXC"
  fi
  r "lxc exec ${NAME} -- bash -c 'cd ${APP_DIR} && docker compose -f deploy/compose.yaml --env-file .env up -d --wait --wait-timeout 180'" </dev/null
  r "lxc exec ${NAME} -- bash -c 'cd ${APP_DIR} && docker compose -f deploy/compose.yaml --env-file .env ps --format \"{{.Name}} {{.Status}}\"'" </dev/null
  CODE="$(r "curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://${IP}:${PUBLISH_PORT}/ping" </dev/null || true)"
  [ "${CODE}" = 200 ] && ok "oauth2-proxy answers on ${IP}:${PUBLISH_PORT} (/ping 200)" || die "/ping on ${IP}:${PUBLISH_PORT} answered '${CODE}'"
  echo ">> Up. Next: the certificate and the vhost, then ${PUBLIC_URL}"
  exit 0
fi

echo ">> LXC ${NAME}"
if [ "${EXISTS}" -eq 0 ]; then
  rt "lxc init ubuntu:24.04 ${NAME} -c security.nesting=true -c boot.autostart=true -c limits.memory=${LXC_MEM} -c snapshots.expiry=7d"
  ok "LXC created"
fi
r "lxc config set ${NAME} security.nesting=true boot.autostart=true limits.memory=${LXC_MEM} snapshots.expiry=7d"
CUR_IP="$(r "lxc config device get ${NAME} eth0 ipv4.address 2>/dev/null || true")"
if [ "${CUR_IP}" != "${IP}" ]; then
  r "lxc config device override ${NAME} eth0 ipv4.address=${IP} 2>/dev/null || lxc config device set ${NAME} eth0 ipv4.address=${IP}"
fi
ok "fixed IP ${IP}, memory ${LXC_MEM}"
r "lxc info ${NAME} | grep -q '^Status: RUNNING'" || { r "lxc start ${NAME}"; ok "LXC started"; }

echo ">> Waiting for LXC boot/network"
r "lxc exec ${NAME} -- cloud-init status --wait >/dev/null 2>&1 || true"
x <<'EOS'
for i in $(seq 1 30); do getent hosts archive.ubuntu.com >/dev/null 2>&1 && exit 0; sleep 2; done
echo "no DNS/network in LXC" >&2; exit 1
EOS
ok "LXC network ok"

echo ">> Docker and git in the LXC (house standard: docker.io + compose v2, dns 1.1.1.1)"
x <<EOS
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
if ! command -v docker >/dev/null 2>&1 || ! command -v git >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq docker.io docker-compose-v2 git curl openssl >/dev/null
fi
mkdir -p /etc/docker
[ -f /etc/docker/daemon.json ] || echo '{"dns":["1.1.1.1","1.0.0.1"]}' > /etc/docker/daemon.json
systemctl enable --now docker >/dev/null 2>&1
docker --version
EOS

echo ">> Firewall in the LXC (nft): ${PUBLISH_PORT}, ${INNER_PORTS} only from ${HOST_GW_IP} and ${MONITOR_IP}"
x <<EOS
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
command -v nft >/dev/null 2>&1 || apt-get install -y -qq nftables >/dev/null
cat > /etc/nftables.conf <<'NFT'
#!/usr/sbin/nft -f
# Generated by ops/provision_lxc.sh. Own table: does not touch Docker rules.
NFT
cat >> /etc/nftables.conf <<NFT
add table inet oute_draw
delete table inet oute_draw
table inet oute_draw {
  chain draw_forward {
    type filter hook forward priority -10; policy accept;
    iifname "eth0" tcp dport { ${PUBLISH_PORT}, ${INNER_PORTS} } ip saddr != { ${HOST_GW_IP}, ${MONITOR_IP} } counter drop
  }
}
NFT
nft -c -f /etc/nftables.conf
nft -f /etc/nftables.conf
systemctl enable nftables >/dev/null 2>&1
nft list table inet oute_draw
EOS
ok "firewall applied and persisted (/etc/nftables.conf)"

echo ">> Checkout in ${APP_DIR} (the pull deploy fast-forwards it afterwards)"
x <<EOS
set -euo pipefail
if [ -d ${APP_DIR}/.git ]; then
  echo "already cloned: left as it is"
else
  mkdir -p ${APP_DIR}
  git clone --quiet ${REPO_URL} ${APP_DIR}
fi
touch ${APP_DIR}/emails.txt
[ -f ${APP_DIR}/.env ] || install -m 600 /dev/null ${APP_DIR}/.env
git -C ${APP_DIR} log --oneline -1
EOS
ok "checkout ready"

echo ">> ${APP_DIR}/.env (values already there are kept)"
{
  echo "DRAW_PUBLIC_URL=${PUBLIC_URL}"
  echo "DRAW_PUBLICAR=${IP}:${PUBLISH_PORT}"
  echo "DRAW_DB_SCHEMA=${DB_SCHEMA}"
  echo "DRAW_DEFAULT_ROLE=editor"
  echo "DRAW_SECRET=$(openssl rand -hex 32)"
  echo "OAUTH2_PROXY_COOKIE_SECRET=$(openssl rand -base64 32 | tr -- '+/' '-_' | tr -d '\n')"
} | env_merge keep
if ! env_has DRAW_DATABASE_URL; then
  PW="$(ask "password of ${DB_USER} (from the vault)" 1)"
  printf 'DRAW_DATABASE_URL=postgres://%s:%s@%s:%s/postgres\n' "${DB_USER}" "${PW}" "${DB_HOST}" "${DB_PORT}" | env_merge set
  unset PW
fi
for k in OAUTH2_PROXY_CLIENT_ID OAUTH2_PROXY_CLIENT_SECRET; do
  if ! env_has "${k}"; then
    # Assigned first: a failure inside a $(...) in printf's arguments would not stop the script.
    V="$(ask "Google ${k#OAUTH2_PROXY_} (from the vault)" 1)"
    printf '%s=%s\n' "${k}" "${V}" | env_merge set
    unset V
  fi
done
if ! env_has DRAW_ADMIN_EMAILS; then
  EMAIL="${ADMIN_EMAIL:-}"
  [ -n "${EMAIL}" ] || EMAIL="$(ask "your Google account e-mail (admin of the app)" 0)"
  safe "${EMAIL}" || die "invalid e-mail"
  printf 'DRAW_ADMIN_EMAILS=%s\n' "${EMAIL}" | env_merge set
  printf '%s\n' "${EMAIL}" | r "lxc exec ${NAME} -- tee -a ${APP_DIR}/emails.txt >/dev/null"
fi
ok ".env complete (mode 600, never printed)"

echo
echo ">> Done. Next: ./ops/provision_lxc.sh --up   (after the DB firewall lists ${IP} and the image is public or logged in)"
