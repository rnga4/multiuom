#!/usr/bin/env bash
# Backup harian database (pg_dump | gzip), simpan 14 terakhir. Dipanggil cron.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a

mkdir -p backups
ts=$(date +%Y%m%d-%H%M%S)
out="backups/multiuom-$ts.sql.gz"

docker compose exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --clean | gzip > "$out"
gzip -t "$out" # jangan simpan dump rusak
ls -1t backups/multiuom-*.sql.gz 2>/dev/null | tail -n +15 | xargs -r rm --
echo "ok $out $(du -h "$out" | cut -f1)"
