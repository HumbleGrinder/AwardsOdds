#!/usr/bin/env bash
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "Usage: $0 /full/path/to/backup.sql.gz"
  exit 1
fi

BACKUP_FILE="$1"

if [ ! -f "$BACKUP_FILE" ]; then
  echo "[fail] backup file not found: $BACKUP_FILE"
  exit 1
fi

cd /srv/awardsodds/repo/V2
set -a
source .env
set +a

echo "About to restore $BACKUP_FILE into $POSTGRES_DB."
echo "This will drop and recreate the database. Press Ctrl+C now to abort."
sleep 5

docker compose exec -T db psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS $POSTGRES_DB;"
docker compose exec -T db psql -U "$POSTGRES_USER" -d postgres -c "CREATE DATABASE $POSTGRES_DB;"
gunzip -c "$BACKUP_FILE" | docker compose exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"

echo "[ok] restore complete"
