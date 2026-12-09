#!/usr/bin/env bash
# =============================================================================
# awardsodds.com v5.2 — Sequential Pi Collector + Delta-Gated Snapshot Sync
# =============================================================================
# Guards against concurrent runs via flock, runs the lightweight Python
# Polymarket/Kalshi collector first so Python exits completely before Node
# starts (critical on 1 GB Pi 3B+ RAM), then compiles & optionally pushes
# static JSON snapshots via `pnpm pi:sync`.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
LOCK_FILE="${AWARDSODDS_POLL_LOCK:-/tmp/awardsodds-poll.lock}"

SHOW_ARGS=()
SOURCE_VAL=""
DRY_RUN=0
FORCE_WRITE=0
PUSH=0
NO_SYNC=0
VERBOSE=0

usage() {
  cat <<'EOF'
Usage: ./deploy/pi/run-poll-and-sync.sh [options]

Options:
  --show SLUG     Poll only the specified show slug (repeatable)
  --source SRC    Exchange source to poll: all | polymarket | kalshi
  --dry-run       Run collector in dry-run mode and skip pi:sync
  --force-write   Bypass snapshot write deduplication in collector
  --push          Pass --push to `pnpm pi:sync` (off by default)
  --no-sync       Run collector only; skip `pnpm pi:sync`
  --verbose       Verbose collector output
  -h, --help      Show this help text
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --show)
      SHOW_ARGS+=("--show" "$2"); shift 2 ;;
    --source)
      SOURCE_VAL="$2"; shift 2 ;;
    --dry-run)
      DRY_RUN=1; shift ;;
    --force-write)
      FORCE_WRITE=1; shift ;;
    --push)
      PUSH=1; shift ;;
    --no-sync)
      NO_SYNC=1; shift ;;
    --verbose)
      VERBOSE=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "[run-poll-and-sync] Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "[run-poll-and-sync] Another poll/sync run holds ${LOCK_FILE}; skipping."
  exit 0
fi

VENV_DIR="${BOTS_VENV:-${HOME}/bots-venv}"
if [[ -x "${VENV_DIR}/bin/python" ]]; then
  PYTHON_BIN="${VENV_DIR}/bin/python"
else
  PYTHON_BIN="python3"
fi

INTER_SHOW_DELAY="${AWARDSODDS_SHOW_DELAY:-4}"
if [[ "${#SHOW_ARGS[@]}" -gt 0 ]]; then
  POLL_CMD=("${PYTHON_BIN}" "${REPO_ROOT}/collectors/poll.py" "${SHOW_ARGS[@]}")
  [[ -n "${SOURCE_VAL}" ]] && POLL_CMD+=("--source" "${SOURCE_VAL}")
  [[ "${DRY_RUN}" -eq 1 ]] && POLL_CMD+=("--dry-run")
  [[ "${FORCE_WRITE}" -eq 1 ]] && POLL_CMD+=("--force-write")
  [[ "${VERBOSE}" -eq 1 ]] && POLL_CMD+=("--verbose")
  echo "[run-poll-and-sync] Step 1/2: Running collector (${PYTHON_BIN})..."
  "${POLL_CMD[@]}"
else
  # Sequential per-show polling keeps Pi 3B+ RAM flat and avoids Kalshi burst 429s
  ENABLED_SHOWS=()
  while IFS= read -r show_line; do
    [[ -n "${show_line}" ]] && ENABLED_SHOWS+=("${show_line}")
  done < <("${PYTHON_BIN}" -c "import json; d=json.load(open('${REPO_ROOT}/collectors/markets.json')); print('\n'.join(k for k,v in d['shows'].items() if v.get('enabled', True)))")

  echo "[run-poll-and-sync] Step 1/2: Polling ${#ENABLED_SHOWS[@]} shows sequentially (${PYTHON_BIN})..."
  SHOW_IDX=0
  for show_slug in "${ENABLED_SHOWS[@]}"; do
    SHOW_IDX=$((SHOW_IDX + 1))
    echo "[run-poll-and-sync]   (${SHOW_IDX}/${#ENABLED_SHOWS[@]}) Polling show '${show_slug}'..."
    POLL_CMD=("${PYTHON_BIN}" "${REPO_ROOT}/collectors/poll.py" "--show" "${show_slug}")
    [[ -n "${SOURCE_VAL}" ]] && POLL_CMD+=("--source" "${SOURCE_VAL}")
    [[ "${DRY_RUN}" -eq 1 ]] && POLL_CMD+=("--dry-run")
    [[ "${FORCE_WRITE}" -eq 1 ]] && POLL_CMD+=("--force-write")
    [[ "${VERBOSE}" -eq 1 ]] && POLL_CMD+=("--verbose")
    "${POLL_CMD[@]}" || echo "[run-poll-and-sync]   Warning: poll failed for '${show_slug}', continuing..." >&2
    if [[ "${SHOW_IDX}" -lt "${#ENABLED_SHOWS[@]}" && "${INTER_SHOW_DELAY}" -gt 0 ]]; then
      sleep "${INTER_SHOW_DELAY}"
    fi
  done
fi

if [[ "${DRY_RUN}" -eq 1 || "${NO_SYNC}" -eq 1 ]]; then
  echo "[run-poll-and-sync] Skipping pi:sync (dry-run or --no-sync)."
  exit 0
fi

export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=384}"
SYNC_CMD=(pnpm --dir "${REPO_ROOT}" pi:sync)
if [[ "${PUSH}" -eq 1 ]]; then
  SYNC_CMD+=(-- --push)
fi

echo "[run-poll-and-sync] Step 2/2: Running pi:sync (NODE_OPTIONS='${NODE_OPTIONS}')..."
"${SYNC_CMD[@]}"
