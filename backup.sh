#!/usr/bin/env bash
# Saves a consistent copy of the database to ./backups while the app keeps running.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
mkdir -p backups
file="crm-$(date +%Y%m%d-%H%M%S).db"
docker compose exec -T app node -e '
  require("better-sqlite3")("/data/crm.db", { readonly: true })
    .backup("/data/backup.tmp")
    .catch((e) => { console.error(e); process.exit(1); })'
docker compose cp app:/data/backup.tmp "backups/$file"
docker compose exec -T app rm -f /data/backup.tmp
echo "Saved backups/$file"
