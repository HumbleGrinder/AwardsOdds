#!/usr/bin/env bash
# =============================================================================
# awardsodds.com v5.2 — Verified PostgreSQL Restore Script
# =============================================================================
# Restores a backup created by deploy/pi/backup-db.sh (.dump) or plain/gzipped
# SQL (.sql / .sql.gz) atomically inside a single transaction.
# Validates the archive before touching the live database.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

BACKUP_DIR="${BACKUP_DIR:-${HOME}/backups/awardsodds}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env}"
ASSUME_YES=0
USE_LATEST=0
BACKUP_FILE=""

usage() {
  cat <<'EOF'
Usage: ./deploy/pi/restore-db.sh [options] [<backup-file>]

Options:
  --latest          Restore the newest awardsodds_*.dump archive in BACKUP_DIR
  --dir DIR         Backup directory used with --latest (default: ~/backups/awardsodds)
  --env-file PATH   Path to .env file containing DATABASE_URL (default: <repo>/.env)
  --yes             Skip interactive confirmation prompt
  -h, --help        Show this help text

Examples:
  ./deploy/pi/restore-db.sh ~/backups/awardsodds/awardsodds_20261207_031500Z.dump
  ./deploy/pi/restore-db.sh --latest --yes
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --latest)
      USE_LATEST=1; shift ;;
    --dir)
      BACKUP_DIR="$2"; shift 2 ;;
    --env-file)
      ENV_FILE="$2"; shift 2 ;;
    --yes|-y)
      ASSUME_YES=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    -*)
      echo "[restore-db] Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
    *)
      if [[ -n "${BACKUP_FILE}" ]]; then
        echo "[restore-db] Multiple backup files specified." >&2
        exit 1
      fi
      BACKUP_FILE="$1"; shift ;;
  esac
done

load_database_url() {
  if [[ -n "${DATABASE_URL:-}" ]]; then
    return 0
  fi
  if [[ ! -f "${ENV_FILE}" ]]; then
    echo "[restore-db] DATABASE_URL is not set and ${ENV_FILE} does not exist." >&2
    exit 1
  fi
  local raw
  raw="$(grep -E '^[[:space:]]*DATABASE_URL=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- | tr -d '\r')"
  raw="${raw#\"}"
  raw="${raw%\"}"
  raw="${raw#\'}"
  raw="${raw%\'}"
  if [[ -z "${raw}" ]]; then
    echo "[restore-db] Could not parse DATABASE_URL from ${ENV_FILE}." >&2
    exit 1
  fi
  DATABASE_URL="${raw}"
}

for bin in psql pg_restore; do
  if ! command -v "${bin}" >/dev/null 2>&1; then
    echo "[restore-db] Required tool '${bin}' not found. Install postgresql-client." >&2
    exit 1
  fi
done

if [[ "${USE_LATEST}" -eq 1 ]]; then
  if [[ ! -d "${BACKUP_DIR}" ]]; then
    echo "[restore-db] Backup directory does not exist: ${BACKUP_DIR}" >&2
    exit 1
  fi
  BACKUP_FILE="$(find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name 'awardsodds_*.dump' -o -name 'awardsodds_*.sql.gz' -o -name 'awardsodds_*.sql' \) -printf '%T@ %p\n' | sort -nr | head -n1 | cut -d' ' -f2-)"
fi

if [[ -z "${BACKUP_FILE}" ]]; then
  echo "[restore-db] Specify a backup file path or pass --latest." >&2
  usage >&2
  exit 1
fi

if [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "[restore-db] Backup file not found: ${BACKUP_FILE}" >&2
  exit 1
fi

load_database_url

# Verify backup archive integrity before modifying the database
echo "[restore-db] Verifying backup file integrity: ${BACKUP_FILE}"
case "${BACKUP_FILE}" in
  *.dump)
    pg_restore --list "${BACKUP_FILE}" >/dev/null
    RESTORE_MODE="custom"
    ;;
  *.sql.gz)
    gzip -t "${BACKUP_FILE}"
    RESTORE_MODE="sql_gz"
    ;;
  *.sql)
    RESTORE_MODE="sql"
    ;;
  *)
    # Attempt custom format detection for arbitrary filenames
    if pg_restore --list "${BACKUP_FILE}" >/dev/null 2>&1; then
      RESTORE_MODE="custom"
    else
      echo "[restore-db] Unsupported or corrupt backup format: ${BACKUP_FILE}" >&2
      exit 1
    fi
    ;;
esac

if [[ "${ASSUME_YES}" -ne 1 ]]; then
  printf '[restore-db] WARNING: This will overwrite tables in the target PostgreSQL database.\n'
  printf '[restore-db] Source file: %s\n' "${BACKUP_FILE}"
  read -r -p "Type 'restore' to continue: " confirm
  if [[ "${confirm}" != "restore" ]]; then
    echo "[restore-db] Aborted."
    exit 1
  fi
fi

echo "[restore-db] Restoring (${RESTORE_MODE} mode) in a single transaction..."
case "${RESTORE_MODE}" in
  custom)
    pg_restore \
      --dbname="${DATABASE_URL}" \
      --clean \
      --if-exists \
      --no-owner \
      --no-privileges \
      --single-transaction \
      "${BACKUP_FILE}"
    ;;
  sql_gz)
    gunzip -c "${BACKUP_FILE}" | psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 --single-transaction >/dev/null
    ;;
  sql)
    psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 --single-transaction -f "${BACKUP_FILE}" >/dev/null
    ;;
esac

echo "[restore-db] Restore complete. Verifying canonical table row counts:"
psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -c "
SELECT table_name,
       (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int AS row_count
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;
"
