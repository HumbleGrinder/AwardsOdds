#!/usr/bin/env bash
# =============================================================================
# awardsodds.com v5.2 — One-Command Pi Update Script (`ao-update`)
# =============================================================================
# Safely fast-forward pulls the current branch (e.g. `2027`) from origin, then
# ONLY runs the follow-up steps whose files actually changed:
#   - package.json / pnpm-workspace.yaml -> pnpm install (384 MB RAM cap)
#   - supabase/migrations/*              -> pnpm db:migrate
#   - deploy/pi/99-awardsodds-pi3.conf   -> reinstall conf.d + restart Postgres
#
# Installed as `/usr/local/bin/ao-update` by deploy/pi/setup-pi.sh so you can
# run `ao-update` from any directory on the Pi.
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

usage() {
  cat <<'EOF'
Usage: ao-update [options]

Pulls the latest commits for the active branch (e.g. 2027) and runs any needed
dependency, migration, or Postgres config updates automatically.

Options:
  --check     Fetch and show incoming commits without modifying local files
  --force     Re-run pnpm install and db:migrate even if already up to date
  -h, --help  Show this help text
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check)
      CHECK_ONLY=1; shift ;;
    --force)
      FORCE_STEPS=1; shift ;;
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

if [[ -n "$(git status --porcelain)" ]]; then
  echo "[ao-update] Refusing to pull: working tree has local uncommitted changes:" >&2
  git status -s >&2
  echo "[ao-update] Commit, stash, or discard local changes first." >&2
  exit 1
fi

CHANGED_FILES=""
if [[ "${OLD_HEAD}" == "${REMOTE_HEAD}" ]]; then
  echo "[ao-update] Already up to date ($(git rev-parse --short HEAD))."
else
  echo "[ao-update] Pulling updates:"
  git log --oneline "${OLD_HEAD}..${REMOTE_HEAD}"
  git pull --ff-only origin "${BRANCH}"
  NEW_HEAD="$(git rev-parse HEAD)"
  CHANGED_FILES="$(git diff --name-only "${OLD_HEAD}" "${NEW_HEAD}")"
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

echo "[ao-update] Done. Now at $(git rev-parse --short HEAD) on branch '${BRANCH}'."
