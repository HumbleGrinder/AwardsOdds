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

POLL_CMD=("${PYTHON_BIN}" "${REPO_ROOT}/collectors/poll.py")
if [[ "${#SHOW_ARGS[@]}" -gt 0 ]]; then
  POLL_CMD+=("${SHOW_ARGS[@]}")
fi
if [[ -n "${SOURCE_VAL}" ]]; then
  POLL_CMD+=("--source" "${SOURCE_VAL}")
fi
if [[ "${DRY_RUN}" -eq 1 ]]; then
  POLL_CMD+=("--dry-run")
fi
if [[ "${FORCE_WRITE}" -eq 1 ]]; then
  POLL_CMD+=("--force-write")
fi
if [[ "${VERBOSE}" -eq 1 ]]; then
  POLL_CMD+=("--verbose")
fi

echo "[run-poll-and-sync] Step 1/2: Running collector (${PYTHON_BIN})..."
"${POLL_CMD[@]}"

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
