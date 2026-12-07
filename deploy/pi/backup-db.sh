#!/usr/bin/env bash
# =============================================================================
# awardsodds.com v5.2 — Compressed PostgreSQL Backup Script (14-Day Retention)
# =============================================================================
# Produces a single compressed pg_dump custom archive (.dump) per run, verifies
# it with `pg_restore --list` before moving it into place, and prunes archives
# older than RETENTION_DAYS (default: 14) only after a successful backup.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

BACKUP_DIR="${BACKUP_DIR:-${HOME}/backups/awardsodds}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env}"

usage() {
  cat <<'EOF'
Usage: ./deploy/pi/backup-db.sh [options]

Options:
  --dir DIR             Directory for backup archives (default: ~/backups/awardsodds)
  --retention-days N    Delete backups older than N days (default: 14)
  --env-file PATH       Path to .env file containing DATABASE_URL (default: <repo>/.env)
  -h, --help            Show this help text
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir)
      BACKUP_DIR="$2"; shift 2 ;;
    --retention-days)
      RETENTION_DAYS="$2"; shift 2 ;;
    --env-file)
      ENV_FILE="$2"; shift 2 ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "[backup-db] Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

load_database_url() {
  if [[ -n "${DATABASE_URL:-}" ]]; then
    return 0
  fi
  if [[ ! -f "${ENV_FILE}" ]]; then
    echo "[backup-db] DATABASE_URL is not set and ${ENV_FILE} does not exist." >&2
    exit 1
  fi
  local raw
  raw="$(grep -E '^[[:space:]]*DATABASE_URL=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- | tr -d '\r')"
  raw="${raw#\"}"
  raw="${raw%\"}"
  raw="${raw#\'}"
  raw="${raw%\'}"
  if [[ -z "${raw}" ]]; then
    echo "[backup-db] Could not parse DATABASE_URL from ${ENV_FILE}." >&2
    exit 1
  fi
  DATABASE_URL="${raw}"
}

for bin in pg_dump pg_restore; do
  if ! command -v "${bin}" >/dev/null 2>&1; then
    echo "[backup-db] Required tool '${bin}' not found. Install postgresql-client." >&2
    exit 1
  fi
done

if [[ ! "${RETENTION_DAYS}" =~ ^[0-9]+$ ]]; then
  echo "[backup-db] --retention-days must be a non-negative integer." >&2
  exit 1
fi

load_database_url

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

STAMP="$(date -u +%Y%m%d_%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/awardsodds_${STAMP}.dump"
TMP_FILE="${OUT_FILE}.tmp.$$"

cleanup() {
  rm -f "${TMP_FILE}"
}
trap cleanup EXIT

echo "[backup-db] Starting compressed PostgreSQL dump (${STAMP})..."
pg_dump \
  --dbname="${DATABASE_URL}" \
  --format=custom \
  -Z 6 \
  --no-owner \
  --no-privileges \
  --file="${TMP_FILE}"

# Verify archive table-of-contents before promoting to final file
pg_restore --list "${TMP_FILE}" >/dev/null

chmod 600 "${TMP_FILE}"
mv "${TMP_FILE}" "${OUT_FILE}"
trap - EXIT

SIZE_HUMAN="$(du -h "${OUT_FILE}" | awk '{print $1}')"
echo "[backup-db] Verified backup written: ${OUT_FILE} (${SIZE_HUMAN})"

# Prune older backups only after the new archive has been verified
PRUNED_COUNT=0
while IFS= read -r -d '' old_file; do
  rm -f "${old_file}"
  PRUNED_COUNT=$((PRUNED_COUNT + 1))
done < <(find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'awardsodds_*.dump' -mtime +"${RETENTION_DAYS}" -print0)

TOTAL_BACKUPS="$(find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'awardsodds_*.dump' | wc -l | tr -d ' ')"
echo "[backup-db] Retention (${RETENTION_DAYS}d): pruned ${PRUNED_COUNT} old archive(s); ${TOTAL_BACKUPS} archive(s) retained."
