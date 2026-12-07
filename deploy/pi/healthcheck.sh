#!/usr/bin/env bash
# =============================================================================
# awardsodds.com v5.2 — Raspberry Pi PostgreSQL Healthcheck Script
# =============================================================================
# Verifies:
#   1. PostgreSQL accepts connections via DATABASE_URL
#   2. All 9 canonical tables from supabase/migrations/001_init.sql exist
#   3. Reports DB size, connections, Pi 3B+ tuning settings, row counts,
#      latest market/sportsbook timestamps, unmapped count, and host RAM/disk.
# Exits 0 when healthy, non-zero if Postgres is unreachable or tables are missing.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env}"
QUIET=0

EXPECTED_TABLES=(
  award_shows
  categories
  contenders
  external_mappings
  unmapped_outcomes
  market_snapshots
  sportsbook_quotes
  catalysts
  ingest_runs
)

usage() {
  cat <<'EOF'
Usage: ./deploy/pi/healthcheck.sh [options]

Options:
  --env-file PATH   Path to .env file containing DATABASE_URL (default: <repo>/.env)
  --quiet           Suppress detailed output; exit code still indicates health
  -h, --help        Show this help text
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      ENV_FILE="$2"; shift 2 ;;
    --quiet|-q)
      QUIET=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "[healthcheck] Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

load_database_url() {
  if [[ -n "${DATABASE_URL:-}" ]]; then
    return 0
  fi
  if [[ ! -f "${ENV_FILE}" ]]; then
    echo "[healthcheck] FAIL: DATABASE_URL is not set and ${ENV_FILE} does not exist." >&2
    exit 1
  fi
  local raw
  raw="$(grep -E '^[[:space:]]*DATABASE_URL=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- | tr -d '\r')"
  raw="${raw#\"}"
  raw="${raw%\"}"
  raw="${raw#\'}"
  raw="${raw%\'}"
  if [[ -z "${raw}" ]]; then
    echo "[healthcheck] FAIL: Could not parse DATABASE_URL from ${ENV_FILE}." >&2
    exit 1
  fi
  DATABASE_URL="${raw}"
}

for bin in psql pg_isready; do
  if ! command -v "${bin}" >/dev/null 2>&1; then
    echo "[healthcheck] FAIL: Required tool '${bin}' not found. Install postgresql-client." >&2
    exit 1
  fi
done

load_database_url

# 1. Reachability check
if ! pg_isready -d "${DATABASE_URL}" -q; then
  echo "[healthcheck] FAIL: PostgreSQL is not accepting connections." >&2
  exit 1
fi

if ! psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc "SELECT 1;" >/dev/null 2>&1; then
  echo "[healthcheck] FAIL: Authenticated query (SELECT 1) failed." >&2
  exit 1
fi

# 2. Verify all 9 canonical tables exist in public schema
EXISTING_TABLES="$(psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc "
  SELECT table_name
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
")"

MISSING=()
for tbl in "${EXPECTED_TABLES[@]}"; do
  if ! printf '%s\n' "${EXISTING_TABLES}" | grep -Fxq "${tbl}"; then
    MISSING+=("${tbl}")
  fi
done

if [[ "${#MISSING[@]}" -gt 0 ]]; then
  echo "[healthcheck] FAIL: Missing ${#MISSING[@]} canonical table(s): ${MISSING[*]}" >&2
  echo "[healthcheck] Run 'pnpm db:migrate' to apply supabase/migrations/001_init.sql." >&2
  exit 1
fi

if [[ "${QUIET}" -eq 1 ]]; then
  exit 0
fi

# 3. Detailed report
echo "=== AwardsOdds PostgreSQL Healthcheck ==="
psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -AtF $'\t' -c "
SELECT
  current_database(),
  version(),
  pg_size_pretty(pg_database_size(current_database())),
  (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()),
  current_setting('max_connections'),
  current_setting('listen_addresses'),
  current_setting('shared_buffers'),
  current_setting('work_mem'),
  current_setting('synchronous_commit'),
  current_setting('wal_compression'),
  current_setting('checkpoint_timeout');
" | while IFS=$'\t' read -r db ver size conns max_conns listen shared work sync_c wal_c ckpt; do
  echo "Database    : ${db} (${size})"
  echo "Server      : ${ver%%,*}"
  echo "Connections : ${conns} / ${max_conns} (listen_addresses=${listen})"
  echo "Pi Tuning   : shared_buffers=${shared}, work_mem=${work}, synchronous_commit=${sync_c}, wal_compression=${wal_c}, checkpoint_timeout=${ckpt}"
done

echo ""
echo "--- Canonical Tables (9/9 Present) ---"
psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -c "
SELECT tbl AS table_name, cnt AS rows
FROM (VALUES
  ('award_shows',       (SELECT count(*) FROM award_shows)),
  ('categories',        (SELECT count(*) FROM categories)),
  ('contenders',        (SELECT count(*) FROM contenders)),
  ('external_mappings', (SELECT count(*) FROM external_mappings)),
  ('unmapped_outcomes', (SELECT count(*) FROM unmapped_outcomes)),
  ('market_snapshots',  (SELECT count(*) FROM market_snapshots)),
  ('sportsbook_quotes', (SELECT count(*) FROM sportsbook_quotes)),
  ('catalysts',         (SELECT count(*) FROM catalysts)),
  ('ingest_runs',       (SELECT count(*) FROM ingest_runs))
) AS t(tbl, cnt)
ORDER BY tbl;
"

echo "--- Data Freshness ---"
psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -AtF $'\t' -c "
SELECT
  COALESCE(to_char(MAX(captured_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS\"Z\"'), 'none')
FROM market_snapshots;
" | while IFS= read -r ts; do echo "Latest market_snapshot : ${ts}"; done

psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -AtF $'\t' -c "
SELECT
  COALESCE(to_char(MAX(captured_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS\"Z\"'), 'none')
FROM sportsbook_quotes WHERE is_active = TRUE;
" | while IFS= read -r ts; do echo "Latest active book     : ${ts}"; done

UNMAPPED="$(psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc "SELECT count(*) FROM unmapped_outcomes WHERE resolved = FALSE;")"
echo "Unresolved unmapped    : ${UNMAPPED}"

echo ""
echo "--- Host Resources ---"
MEM_LINE="$(free -m | awk '/^Mem:/ {printf "RAM: %dMB total / %dMB available", $2, $7}')"
MEM_AVAIL="$(free -m | awk '/^Mem:/ {print $7}')"
SWAP_LINE="$(free -m | awk '/^Swap:/ {printf "Swap: %dMB used / %dMB total", $3, $2}')"
DISK_PCT="$(df -P / | awk 'NR==2 {gsub("%",""); print $5}')"
DISK_LINE="$(df -h / | awk 'NR==2 {printf "Disk (/): %s used / %s total (%s)", $3, $2, $5}')"
echo "${MEM_LINE} | ${SWAP_LINE}"
echo "${DISK_LINE}"

if [[ -n "${MEM_AVAIL}" && "${MEM_AVAIL}" -lt 100 ]]; then
  echo "[WARN] Available RAM is low (${MEM_AVAIL} MB < 100 MB)."
fi
if [[ -n "${DISK_PCT}" && "${DISK_PCT}" -ge 85 ]]; then
  echo "[WARN] Root disk usage is high (${DISK_PCT}% >= 85%)."
fi

echo ""
echo "[healthcheck] OK — PostgreSQL and all 9 canonical tables are healthy."
