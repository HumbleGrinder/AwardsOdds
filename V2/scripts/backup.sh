#!/usr/bin/env bash
set -euo pipefail

cd /srv/awardsodds/repo/V2
set -a
source .env
set +a

BACKUP_DIR=/srv/awardsodds/backups
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
OUT_FILE="${BACKUP_DIR}/awardsodds_${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

docker compose exec -T db pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" | gzip > "$OUT_FILE"

find "$BACKUP_DIR" -type f -name 'awardsodds_*.sql.gz' -mtime +30 -delete

echo "[ok] backup written to $OUT_FILE"
