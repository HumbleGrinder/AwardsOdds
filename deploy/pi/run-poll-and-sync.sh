#!/usr/bin/env bash
# =============================================================================
# awardsodds.com v5.2 — Sequential Pi Collector + Delta-Gated Snapshot Sync
# =============================================================================
# Can be run directly or via `/usr/local/bin/ao-scrape` from anywhere on the Pi.
# Guards against concurrent runs via flock, runs the lightweight Python
# Polymarket/Kalshi collector first so Python exits completely before Node
# starts (critical on 1 GB Pi 3B+ RAM), then compiles & optionally pushes
# static JSON snapshots via `pnpm pi:sync`.
# =============================================================================
set -euo pipefail

# Resolve symlink target so running via /usr/local/bin/ao-scrape finds REPO_ROOT
SOURCE_PATH="${BASH_SOURCE[0]}"
while [[ -L "${SOURCE_PATH}" ]]; do
  LINK_DIR="$(cd -P "$(dirname "${SOURCE_PATH}")" && pwd)"
  SOURCE_PATH="$(readlink "${SOURCE_PATH}")"
  [[ "${SOURCE_PATH}" != /* ]] && SOURCE_PATH="${LINK_DIR}/${SOURCE_PATH}"
done
SCRIPT_DIR="$(cd -P "$(dirname "${SOURCE_PATH}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
LOCK_FILE="${AWARDSODDS_POLL_LOCK:-/tmp/awardsodds-poll.lock}"

SHOW_SLUGS=()
FORCE_ALL=0
SOURCE_VAL=""
DRY_RUN=0
FORCE_WRITE=0
FORCE_SYNC=0
PUSH=0
NO_SYNC=0
VERBOSE=0

usage() {
  cat <<'EOF'
Usage: ao-scrape [show flags] [options]
   or: ./deploy/pi/run-poll-and-sync.sh [show flags] [options]

Show flags (combinable; defaults to --all if omitted):
  --all           Poll all enabled shows sequentially
  --cc            Poll Critics Choice (critics-choice)
  --gg            Poll Golden Globes (golden-globes)
  --oscars        Poll Oscars (oscars)
  --noms          Poll Oscars Nominations (oscars-nominations)
  --show SLUG     Poll any show slug explicitly (repeatable)

Options:
  --push          Compile snapshots and push to GitHub (sets ALLOW_MAIN_PUSH=1)
  --force         Bypass delta gate in pi:sync (publish & push even on tiny moves)
  --source SRC    Exchange source to poll: all | polymarket | kalshi
  --dry-run       Run collector in dry-run mode and skip pi:sync
  --force-write   Bypass snapshot write deduplication in collector
  --no-sync       Run collector only; skip `pnpm pi:sync`
  --verbose       Verbose collector output
  -h, --help      Show this help text

Examples:
  ao-scrape --gg --push                 # Scrape Golden Globes and push live
  ao-scrape --cc --oscars --push        # Scrape CC + Oscars and push live
  ao-scrape --all --push --force        # Force-scrape & push every show now
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --all)
      FORCE_ALL=1; shift ;;
    --cc)
      SHOW_SLUGS+=("critics-choice"); shift ;;
    --gg)
      SHOW_SLUGS+=("golden-globes"); shift ;;
    --oscars)
      SHOW_SLUGS+=("oscars"); shift ;;
    --noms)
      SHOW_SLUGS+=("oscars-nominations"); shift ;;
    --show)
      SHOW_SLUGS+=("$2"); shift 2 ;;
    --source)
      SOURCE_VAL="$2"; shift 2 ;;
    --dry-run)
      DRY_RUN=1; shift ;;
    --force-write)
      FORCE_WRITE=1; shift ;;
    --force)
      FORCE_SYNC=1; shift ;;
    --push)
      PUSH=1; shift ;;
    --no-sync)
      NO_SYNC=1; shift ;;
    --verbose)
      VERBOSE=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "[ao-scrape] Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "[ao-scrape] Another poll/sync run holds ${LOCK_FILE}; skipping."
  exit 0
fi

VENV_DIR="${BOTS_VENV:-${HOME}/bots-venv}"
if [[ -x "${VENV_DIR}/bin/python" ]]; then
  PYTHON_BIN="${VENV_DIR}/bin/python"
else
  PYTHON_BIN="python3"
fi

# Build final ordered list of shows to poll
TARGET_SHOWS=()
if [[ "${FORCE_ALL}" -eq 1 || "${#SHOW_SLUGS[@]}" -eq 0 ]]; then
  while IFS= read -r show_line; do
    [[ -n "${show_line}" ]] && TARGET_SHOWS+=("${show_line}")
  done < <("${PYTHON_BIN}" -c "import json; d=json.load(open('${REPO_ROOT}/collectors/markets.json')); print('\n'.join(k for k,v in d['shows'].items() if v.get('enabled', True)))")
else
  # Deduplicate while preserving order
  for s in "${SHOW_SLUGS[@]}"; do
    dup=0
    for existing in "${TARGET_SHOWS[@]}"; do
      [[ "${existing}" == "${s}" ]] && dup=1 && break
    done
    [[ "${dup}" -eq 0 ]] && TARGET_SHOWS+=("${s}")
  done
fi

INTER_SHOW_DELAY="${AWARDSODDS_SHOW_DELAY:-4}"
echo "[ao-scrape] Step 1/2: Polling ${#TARGET_SHOWS[@]} show(s) sequentially (${PYTHON_BIN})..."
SHOW_IDX=0
for show_slug in "${TARGET_SHOWS[@]}"; do
  SHOW_IDX=$((SHOW_IDX + 1))
  echo "[ao-scrape]   (${SHOW_IDX}/${#TARGET_SHOWS[@]}) Polling '${show_slug}'..."
  POLL_CMD=("${PYTHON_BIN}" "${REPO_ROOT}/collectors/poll.py" "--show" "${show_slug}")
  [[ -n "${SOURCE_VAL}" ]] && POLL_CMD+=("--source" "${SOURCE_VAL}")
  [[ "${DRY_RUN}" -eq 1 ]] && POLL_CMD+=("--dry-run")
  [[ "${FORCE_WRITE}" -eq 1 ]] && POLL_CMD+=("--force-write")
  [[ "${VERBOSE}" -eq 1 ]] && POLL_CMD+=("--verbose")
  "${POLL_CMD[@]}" || echo "[ao-scrape]   Warning: poll failed for '${show_slug}', continuing..." >&2
  if [[ "${SHOW_IDX}" -lt "${#TARGET_SHOWS[@]}" && "${INTER_SHOW_DELAY}" -gt 0 ]]; then
    sleep "${INTER_SHOW_DELAY}"
  fi
done

if [[ "${DRY_RUN}" -eq 1 || "${NO_SYNC}" -eq 1 ]]; then
  echo "[ao-scrape] Skipping pi:sync (dry-run or --no-sync)."
  exit 0
fi

export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=384}"
SYNC_CMD=(pnpm --dir "${REPO_ROOT}" pi:sync)
SYNC_FLAGS=()
if [[ "${PUSH}" -eq 1 ]]; then
  export ALLOW_MAIN_PUSH=1
  SYNC_FLAGS+=("--push")
fi
if [[ "${FORCE_SYNC}" -eq 1 ]]; then
  SYNC_FLAGS+=("--force")
fi
if [[ "${#SYNC_FLAGS[@]}" -gt 0 ]]; then
  SYNC_CMD+=(-- "${SYNC_FLAGS[@]}")
fi

echo "[ao-scrape] Step 2/2: Running pi:sync (NODE_OPTIONS='${NODE_OPTIONS}')..."
"${SYNC_CMD[@]}"
