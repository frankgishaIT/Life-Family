#!/bin/sh
# Makes a consistent copy of the database and all uploaded files while the app runs, then copies it out of the container.
# Run daily from cron, and copy backups/ to storage off this server (kept in Rwanda, per the hosting decision).
set -e
cd "$(dirname "$0")/.."
mkdir -p backups
docker compose exec -T app node --disable-warning=ExperimentalWarning dist/server.js backup
latest=$(docker compose exec -T app sh -c 'ls -td /data/backups/*/ | head -1' | tr -d '\r')
docker compose cp "app:${latest%/}" "backups/"
docker compose exec -T app sh -c 'ls -td /data/backups/*/ | tail -n +4 | xargs -r rm -rf'    # keep 3 inside the container
find backups -mindepth 1 -maxdepth 1 -type d -mtime +30 -exec rm -rf {} +                  # keep 30 days here
echo "Backup saved to backups/$(basename "${latest%/}")"
