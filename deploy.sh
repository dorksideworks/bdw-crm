#!/usr/bin/env bash
# Installs (or updates) Bodywise CRM on an Ubuntu server. Safe to run repeatedly.
set -euo pipefail
cd "$(dirname "$0")"

usage() {
  cat <<'USAGE'
Usage: sudo ./deploy.sh [options]

  --domain NAME   Serve on this domain with automatic HTTPS
  --live          Accept form submissions only from ALLOWED_ORIGINS
  --public        Accept form submissions from anywhere (for testing)

Choices are saved in .env, so later runs don't need to repeat them.
USAGE
}

domain="" access=""
while [ $# -gt 0 ]; do
  case "$1" in
    --domain)
      domain="${2:-}"
      [[ "$domain" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "--domain needs a name like crm.example.com (no https://)" >&2; exit 1; }
      shift 2 ;;
    --live) access=restricted; shift ;;
    --public) access=public; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 1 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo: sudo ./deploy.sh" >&2; exit 1; }

if ! docker compose version >/dev/null 2>&1; then
  echo "==> Installing Docker"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates >/dev/null
  installer="$(mktemp)"
  curl -fsSL https://get.docker.com -o "$installer"
  sh "$installer"
  rm -f "$installer"
fi
if [ -d /run/systemd/system ]; then systemctl enable --now docker >/dev/null 2>&1; fi

get_env() { sed -n "s/^$1=//p" .env | tail -n 1; }
# Values written by this script never contain "|", the sed delimiter.
set_env() {
  if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '\n%s=%s\n' "$1" "$2" >> .env; fi
}
random_hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

first_run=false
if [ ! -f .env ]; then
  first_run=true
  echo "==> Creating .env"
  (umask 077; cp .env.example .env)
  chmod 600 .env
  set_env ADMIN_PASSWORD "$(random_hex 10)"
  set_env SESSION_SECRET "$(random_hex 32)"
  # Let whoever ran sudo edit the file afterwards.
  if [ -n "${SUDO_UID:-}" ]; then chown "$SUDO_UID:$SUDO_GID" .env; fi
fi
# Also covers servers first deployed before the API key existed.
new_key=false
if [ -z "$(get_env API_KEY)" ]; then
  new_key=true
  set_env API_KEY "$(random_hex 32)"
fi
if [ -n "$domain" ]; then set_env DOMAIN "$domain"; fi
if [ -n "$access" ]; then set_env API_ACCESS "$access"; fi

echo "==> Building and starting"
docker compose up -d --build --wait --remove-orphans || {
  echo "Startup failed. Recent logs:" >&2
  docker compose logs --tail 40 >&2
  exit 1
}

site="$(get_env DOMAIN)"
if [ -n "$site" ]; then
  url="https://$site"
else
  port="$(get_env HTTP_PORT)"
  url="http://$(hostname -I | awk '{print $1}')"
  if [ "${port:-80}" != 80 ]; then url="$url:$port"; fi
fi

echo
echo "Bodywise CRM is running at $url"
if $first_run; then
  echo "  Username: $(get_env ADMIN_USERNAME)"
  echo "  Password: $(get_env ADMIN_PASSWORD)   (also saved in .env)"
fi
if $new_key; then
  echo "  API key:  $(get_env API_KEY)   (also saved in .env)"
fi
if [ "$(get_env API_ACCESS)" = public ]; then
  echo "  Forms: accepted from any website. Before going live, run: sudo ./deploy.sh --live"
else
  echo "  Forms: only accepted from $(get_env ALLOWED_ORIGINS)"
fi
