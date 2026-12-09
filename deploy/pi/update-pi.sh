#!/usr/bin/env bash
# =============================================================================
# awardsodds.com v5.2 — One-Command Pi Update, Sync & Rebuild Script (`ao-update`)
# =============================================================================
# Smoothly keeps the Pi in sync with GitHub without dirty-tree pull errors:
#   1. Discards locally regenerated `apps/web/public/data/*` snapshots (Postgres
#      is source of truth and `publish:data` regenerates them cleanly).
#   2. Auto-commits any curated Pi edits (`apps/web/public/images/`,
#      `publisher/media-manifest.json`, `collectors/markets.json`) so they are
#      never lost or blocking pulls.
#   3. Pulls with `--rebase origin/<branch>` and pushes any curated Pi commit.
#   4. Runs only the follow-up steps whose files changed (`pnpm install`,
#      `pnpm db:migrate`, `images:sync --db-only`, Python venv, Postgres conf).
#   5. Optional `--publish`, `--build`, or `--serve` (publish + build + preview
#      on `0.0.0.0:4173`).
# =============================================================================
set -euo pipefail

# Resolve symlink target so running via /usr/local/bin/ao-update finds REPO_ROOT
SOURCE_PATH="${BASH_SOURCE[0]}"
while [[ -L "${SOURCE_PATH}" ]]; do
  LINK_DIR="$(cd -P "$(dirname "${SOURCE_PATH}")" && pwd)"
  SOURCE_PATH="$(readlink "${SOURCE_PATH}")"
  [[ "${SOURCE_PATH}" != /* ]] && SOURCE_PATH="${LINK_DIR}/${SOURCE_PATH}"
done
SCRIPT_DIR="$(cd -P "$(dirname "${SOURCE_PATH}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

CHECK_ONLY=0
FORCE_STEPS=0
DO_PUBLISH=0
DO_BUILD=0
DO_SERVE=0
DO_ADMIN=0
SERVE_PORT="${AWARDSODDS_PREVIEW_PORT:-4173}"
ADMIN_PORT="${AWARDSODDS_ADMIN_PORT:-4180}"

usage() {
  cat <<'EOF'
Usage: ao-update [options]

Pulls the latest commits for the active branch (e.g. 2027), cleanly handles
Pi-generated snapshots & curated Admin UI edits, and runs any needed
dependency, migration, or manifest updates automatically.

Options:
  --check     Fetch and show incoming commits without modifying local files
  --force     Re-run pnpm install, db:migrate, and media manifest sync
  --publish   Run `pnpm publish:data` after updating
  --build     Run `pnpm build` after updating
  --serve     Run publish + build + launch preview server on 0.0.0.0:4173
  --admin     Sync/update and launch the Admin UI on 0.0.0.0:4180
  -h, --help  Show this help text
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check)
      CHECK_ONLY=1; shift ;;
    --force)
      FORCE_STEPS=1; shift ;;
    --publish)
      DO_PUBLISH=1; shift ;;
    --build)
      DO_BUILD=1; shift ;;
    --serve)
      DO_PUBLISH=1; DO_BUILD=1; DO_SERVE=1; shift ;;
    --admin)
      DO_ADMIN=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "[ao-update] Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=384}"

cd "${REPO_ROOT}"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "${BRANCH}" == "HEAD" ]]; then
  echo "[ao-update] Repo is in detached HEAD state. Check out '2027' first." >&2
  exit 1
fi

echo "[ao-update] Repo: ${REPO_ROOT} (branch: ${BRANCH})"
echo "[ao-update] Fetching origin/${BRANCH}..."
git fetch origin "${BRANCH}"

OLD_HEAD="$(git rev-parse HEAD)"
REMOTE_HEAD="$(git rev-parse "origin/${BRANCH}")"

if [[ "${CHECK_ONLY}" -eq 1 ]]; then
  if [[ "${OLD_HEAD}" == "${REMOTE_HEAD}" ]]; then
    echo "[ao-update] Already up to date ($(git rev-parse --short HEAD))."
  else
    echo "[ao-update] Incoming commits on origin/${BRANCH}:"
    git log --oneline "${OLD_HEAD}..${REMOTE_HEAD}"
  fi
  exit 0
fi

# 0a. Discard generated static JSON snapshots (Postgres + publish:data owns these)
if [[ -n "$(git status --porcelain apps/web/public/data)" ]]; then
  echo "[ao-update] Resetting locally regenerated apps/web/public/data/* snapshots..."
  git checkout -- apps/web/public/data/ 2>/dev/null || true
  git clean -fd apps/web/public/data/ >/dev/null 2>&1 || true
fi

# 0b. Auto-commit curated Pi edits (Admin UI images, media-manifest.json, markets.json)
CURATED_COMMITTED=0
if [[ -n "$(git status --porcelain apps/web/public/images publisher/media-manifest.json collectors/markets.json 2>/dev/null)" ]]; then
  echo "[ao-update] Auto-committing curated Pi media/alias edits..."
  git add apps/web/public/images publisher/media-manifest.json collectors/markets.json 2>/dev/null || true
  if ! git diff --cached --quiet; then
    git commit -m "chore(pi): save curated images and manifest edits"
    CURATED_COMMITTED=1
  fi
fi

# 0c. Refuse only if unexpected code files have uncommitted edits
if [[ -n "$(git status --porcelain)" ]]; then
  echo "[ao-update] Refusing to pull: unexpected local uncommitted changes:" >&2
  git status -s >&2
  echo "[ao-update] Commit, stash, or discard these changes first." >&2
  exit 1
fi

CHANGED_FILES=""
CURRENT_HEAD="$(git rev-parse HEAD)"
if [[ "${CURRENT_HEAD}" == "${REMOTE_HEAD}" ]]; then
  echo "[ao-update] Already up to date ($(git rev-parse --short HEAD))."
else
  echo "[ao-update] Rebasing onto origin/${BRANCH}..."
  git pull --rebase origin "${BRANCH}"
  NEW_HEAD="$(git rev-parse HEAD)"
  CHANGED_FILES="$(git diff --name-only "${OLD_HEAD}" "${NEW_HEAD}")"
fi

if [[ "${CURATED_COMMITTED}" -eq 1 ]]; then
  echo "[ao-update] Pushing curated Pi edits to origin/${BRANCH}..."
  git push origin "${BRANCH}"
fi

# 1. Reinstall Node deps only if package manifests changed (or --force)
if [[ "${FORCE_STEPS}" -eq 1 ]] || printf '%s\n' "${CHANGED_FILES}" | grep -Eq '(^|/)package\.json$|^pnpm-workspace\.yaml$|^pnpm-lock\.yaml$'; then
  echo "[ao-update] Package manifests changed — running pnpm install (NODE_OPTIONS='${NODE_OPTIONS}')..."
  if [[ -f pnpm-lock.yaml ]]; then
    pnpm install --frozen-lockfile
  else
    pnpm install
  fi
fi

# 2. Apply SQL migrations only if supabase/migrations/ changed (or --force)
if [[ "${FORCE_STEPS}" -eq 1 ]] || printf '%s\n' "${CHANGED_FILES}" | grep -Eq '^supabase/migrations/'; then
  echo "[ao-update] Migrations changed — running pnpm db:migrate..."
  pnpm db:migrate
fi

# 2b. Sync media-manifest.json image paths into Postgres if manifest changed (or --force)
if [[ -f "${REPO_ROOT}/.env" ]] && { [[ "${FORCE_STEPS}" -eq 1 ]] || printf '%s\n' "${CHANGED_FILES}" | grep -Fxq 'publisher/media-manifest.json'; }; then
  echo "[ao-update] Media manifest changed — syncing image paths to Postgres..."
  pnpm run images:sync -- --db-only
fi

# 3. Sync Python collector venv if requirements changed (or --force) and ~/bots-venv exists
if [[ -x "${HOME}/bots-venv/bin/pip" && -f "${REPO_ROOT}/collectors/requirements.txt" ]]; then
  if [[ "${FORCE_STEPS}" -eq 1 ]] || printf '%s\n' "${CHANGED_FILES}" | grep -Fxq 'collectors/requirements.txt'; then
    echo "[ao-update] Collector requirements changed — syncing ~/bots-venv..."
    "${HOME}/bots-venv/bin/pip" install -q -r "${REPO_ROOT}/collectors/requirements.txt"
  fi
fi

# 4. Reapply Pi Postgres tuning only if 99-awardsodds-pi3.conf changed
if printf '%s\n' "${CHANGED_FILES}" | grep -Fxq 'deploy/pi/99-awardsodds-pi3.conf'; then
  if command -v pg_lsclusters >/dev/null 2>&1; then
    PG_VER="$(pg_lsclusters -h | awk '$2 == "main" {print $1; exit}')"
    if [[ -n "${PG_VER}" && -d "/etc/postgresql/${PG_VER}/main/conf.d" ]]; then
      echo "[ao-update] Postgres tuning file changed — updating /etc/postgresql/${PG_VER}/main/conf.d/99-awardsodds-pi3.conf..."
      sudo install -o postgres -g postgres -m 0644 \
        "${SCRIPT_DIR}/99-awardsodds-pi3.conf" \
        "/etc/postgresql/${PG_VER}/main/conf.d/99-awardsodds-pi3.conf"
      sudo systemctl restart postgresql
    fi
  fi
fi

# 5. Quick database health verification if .env exists
if [[ -f "${REPO_ROOT}/.env" ]] && command -v pg_isready >/dev/null 2>&1; then
  "${SCRIPT_DIR}/healthcheck.sh" --quiet && echo "[ao-update] Healthcheck OK (all 9 tables healthy)."
fi

# 6. Optional publish / build / preview server
if [[ "${DO_PUBLISH}" -eq 1 ]]; then
  echo "[ao-update] Publishing fresh static snapshots from Postgres..."
  pnpm publish:data
fi

if [[ "${DO_BUILD}" -eq 1 ]]; then
  echo "[ao-update] Building web app (NODE_OPTIONS='${NODE_OPTIONS}')..."
  pnpm build
fi

echo "[ao-update] Done. Now at $(git rev-parse --short HEAD) on branch '${BRANCH}'."

if [[ "${DO_ADMIN}" -eq 1 && "${DO_SERVE}" -eq 0 ]]; then
  echo "[ao-update] Launching Admin UI on http://0.0.0.0:${ADMIN_PORT} (Ctrl+C to stop)..."
  exec pnpm admin -- --host=0.0.0.0 --port="${ADMIN_PORT}"
fi

if [[ "${DO_SERVE}" -eq 1 ]]; then
  echo "[ao-update] Launching preview server on http://0.0.0.0:${SERVE_PORT} (Ctrl+C to stop)..."
  exec pnpm --filter web preview -- --host 0.0.0.0 --port "${SERVE_PORT}"
fi
