#!/usr/bin/env bash
# =============================================================================
# awardsodds.com v5.2 — Idempotent Raspberry Pi 3B+ PostgreSQL Setup Script
# =============================================================================
# Configures native Debian/Ubuntu apt PostgreSQL (zero Docker RAM overhead),
# applies deploy/pi/99-awardsodds-pi3.conf, creates the awardsodds role & DB
# (including PG 15+ `public` schema ownership), writes .env (chmod 600),
# installs workspace deps with 1 GB RAM-safe Node limits, and runs migrations.
#
# Safe to re-run: preserves existing .env credentials and skips db:seed once
# award_shows already contains rows (unless --force-seed is passed).
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
CONF_SRC="${SCRIPT_DIR}/99-awardsodds-pi3.conf"

DB_NAME="${AWARDSODDS_DB_NAME:-awardsodds}"
DB_USER="${AWARDSODDS_DB_USER:-awardsodds}"
DB_PASS="${AWARDSODDS_DB_PASS:-}"
BACKUP_DIR="${BACKUP_DIR:-${HOME}/backups/awardsodds}"

SKIP_APT=0
SKIP_NODE=0
FORCE_SEED=0
INSTALL_CRON=0

usage() {
  cat <<'EOF'
Usage: ./deploy/pi/setup-pi.sh [options]

Options:
  --db-name NAME       PostgreSQL database name (default: awardsodds)
  --db-user USER       PostgreSQL role name (default: awardsodds)
  --db-password PASS   PostgreSQL role password (default: keep existing .env or auto-generate)
  --backup-dir DIR     Backup output directory (default: ~/backups/awardsodds)
  --skip-apt           Skip apt-get install of postgresql / postgresql-client
  --skip-node          Skip pnpm install, db:migrate, and db:seed
  --force-seed         Run pnpm db:seed even if award_shows already has rows
  --install-cron       Install nightly 03:15 backup cron job for current user
  -h, --help           Show this help text
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --db-name)
      DB_NAME="$2"; shift 2 ;;
    --db-user)
      DB_USER="$2"; shift 2 ;;
    --db-password)
      DB_PASS="$2"; shift 2 ;;
    --backup-dir)
      BACKUP_DIR="$2"; shift 2 ;;
    --skip-apt)
      SKIP_APT=1; shift ;;
    --skip-node)
      SKIP_NODE=1; shift ;;
    --force-seed)
      FORCE_SEED=1; shift ;;
    --install-cron)
      INSTALL_CRON=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "[setup-pi] Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

if [[ "${EUID}" -eq 0 ]]; then
  echo "[setup-pi] Please run as your normal user (not root). The script calls sudo only where needed." >&2
  exit 1
fi

if [[ ! -f "${CONF_SRC}" ]]; then
  echo "[setup-pi] Missing config file: ${CONF_SRC}" >&2
  exit 1
fi

log() {
  printf '[setup-pi] %s\n' "$*"
}

# Validate simple SQL identifier safety for DB_NAME / DB_USER
if [[ ! "${DB_NAME}" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]; then
  echo "[setup-pi] Invalid --db-name '${DB_NAME}' (use alphanumeric + underscore)." >&2
  exit 1
fi
if [[ ! "${DB_USER}" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]; then
  echo "[setup-pi] Invalid --db-user '${DB_USER}' (use alphanumeric + underscore)." >&2
  exit 1
fi

# 1 GB RAM safety cap for Node/pnpm/tsx on Pi 3B+
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=384}"

log "Host: $(uname -m) | $(grep -E '^PRETTY_NAME=' /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '"' || uname -s)"
log "Memory: $(free -m | awk '/^Mem:/ {printf "%sMB total, %sMB available", $2, $7}') | Swap: $(free -m | awk '/^Swap:/ {printf "%sMB total, %sMB used", $2, $3}')"
log "Repo root: ${REPO_ROOT}"

# 1. Install native PostgreSQL packages if needed
if [[ "${SKIP_APT}" -eq 0 ]]; then
  log "Ensuring native postgresql, postgresql-client, and openssl are installed..."
  sudo apt-get update -qq
  sudo apt-get install -y postgresql postgresql-client openssl
fi

# 2. Detect installed PostgreSQL major version (Debian 12 = 15, Ubuntu 24.04 / Debian 13 = 16)
PG_VER=""
if command -v pg_lsclusters >/dev/null 2>&1; then
  PG_VER="$(pg_lsclusters -h | awk '$2 == "main" {print $1; exit}')"
fi
if [[ -z "${PG_VER}" && -d /etc/postgresql ]]; then
  PG_VER="$(find /etc/postgresql -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -Vr | head -n1)"
fi
if [[ -z "${PG_VER}" ]]; then
  echo "[setup-pi] Could not detect a PostgreSQL cluster under /etc/postgresql." >&2
  exit 1
fi

PG_CONF_DIR="/etc/postgresql/${PG_VER}/main"
PG_CONFD_DIR="${PG_CONF_DIR}/conf.d"
PG_MAIN_CONF="${PG_CONF_DIR}/postgresql.conf"

log "Detected PostgreSQL ${PG_VER} cluster at ${PG_CONF_DIR}"

# 3. Install Pi 3B+ tuning drop-in
sudo mkdir -p "${PG_CONFD_DIR}"
sudo install -o postgres -g postgres -m 0644 "${CONF_SRC}" "${PG_CONFD_DIR}/99-awardsodds-pi3.conf"

# Ensure conf.d is enabled in main postgresql.conf (enabled by default on Debian/Ubuntu)
if ! sudo grep -Eq "^[[:space:]]*include_dir[[:space:]]*=[[:space:]]*'conf\.d'" "${PG_MAIN_CONF}"; then
  log "Enabling include_dir = 'conf.d' in ${PG_MAIN_CONF}"
  printf "\ninclude_dir = 'conf.d'\n" | sudo tee -a "${PG_MAIN_CONF}" >/dev/null
fi

# 4. Enable & restart PostgreSQL service, then wait for 127.0.0.1:5432
log "Enabling and restarting postgresql.service..."
if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
  sudo systemctl enable postgresql >/dev/null 2>&1 || true
  sudo systemctl restart postgresql
else
  sudo pg_ctlcluster "${PG_VER}" main restart
fi

READY=0
for _ in $(seq 1 15); do
  if pg_isready -h 127.0.0.1 -p 5432 -q; then
    READY=1
    break
  fi
  sleep 1
done
if [[ "${READY}" -ne 1 ]]; then
  echo "[setup-pi] PostgreSQL did not become ready on 127.0.0.1:5432 after restart." >&2
  exit 1
fi
log "PostgreSQL ${PG_VER} is accepting connections on 127.0.0.1:5432."

# 5. Resolve DB password (preserve existing .env password on re-runs unless overridden)
ENV_FILE="${REPO_ROOT}/.env"
if [[ -z "${DB_PASS}" && -f "${ENV_FILE}" ]]; then
  EXISTING_URL="$(grep -E '^[[:space:]]*DATABASE_URL=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- | tr -d "\"'")"
  if [[ "${EXISTING_URL}" =~ ^postgres(ql)?://${DB_USER}:([^@]+)@ ]]; then
    DB_PASS="${BASH_REMATCH[2]}"
    log "Reusing existing ${DB_USER} password from ${ENV_FILE}."
  fi
fi

if [[ -z "${DB_PASS}" ]]; then
  DB_PASS="$(openssl rand -hex 24)"
  log "Generated new random 192-bit password for PostgreSQL role '${DB_USER}'."
fi

# 6. Idempotently create/update role, database, and PG 15+ public schema ownership
log "Ensuring role '${DB_USER}' and database '${DB_NAME}' exist..."
ROLE_EXISTS="$(sudo -u postgres psql -Atqc "SELECT 1 FROM pg_roles WHERE rolname = '${DB_USER}'")"
if [[ "${ROLE_EXISTS}" == "1" ]]; then
  sudo -u postgres psql -v ON_ERROR_STOP=1 -v db_user="${DB_USER}" -v db_pass="${DB_PASS}" >/dev/null <<'SQL'
SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', :'db_user', :'db_pass') \gexec
SQL
else
  sudo -u postgres psql -v ON_ERROR_STOP=1 -v db_user="${DB_USER}" -v db_pass="${DB_PASS}" >/dev/null <<'SQL'
SELECT format('CREATE ROLE %I WITH LOGIN PASSWORD %L', :'db_user', :'db_pass') \gexec
SQL
fi

DB_EXISTS="$(sudo -u postgres psql -Atqc "SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'")"
if [[ "${DB_EXISTS}" != "1" ]]; then
  sudo -u postgres psql -v ON_ERROR_STOP=1 -v db_name="${DB_NAME}" -v db_user="${DB_USER}" >/dev/null <<'SQL'
SELECT format('CREATE DATABASE %I OWNER %I ENCODING ''UTF8''', :'db_name', :'db_user') \gexec
SQL
else
  sudo -u postgres psql -v ON_ERROR_STOP=1 -v db_name="${DB_NAME}" -v db_user="${DB_USER}" >/dev/null <<'SQL'
SELECT format('ALTER DATABASE %I OWNER TO %I', :'db_name', :'db_user') \gexec
SQL
fi

# PostgreSQL 15+ revoked CREATE on schema public from PUBLIC by default.
# Transferring public schema ownership ensures 001_init.sql runs cleanly as DB_USER.
sudo -u postgres psql -d "${DB_NAME}" -v ON_ERROR_STOP=1 -v db_user="${DB_USER}" >/dev/null <<'SQL'
SELECT format('ALTER SCHEMA public OWNER TO %I', :'db_user') \gexec
SELECT format('GRANT ALL ON SCHEMA public TO %I', :'db_user') \gexec
SQL

# 7. Write/update .env with strict 0600 permissions
NEW_DATABASE_URL="postgresql://${DB_USER}:${DB_PASS}@127.0.0.1:5432/${DB_NAME}"
if [[ -f "${ENV_FILE}" ]]; then
  TMP_ENV="$(mktemp "${REPO_ROOT}/.env.tmp.XXXXXX")"
  grep -Ev '^[[:space:]]*DATABASE_URL=' "${ENV_FILE}" > "${TMP_ENV}" || true
  printf 'DATABASE_URL=%s\n' "${NEW_DATABASE_URL}" >> "${TMP_ENV}"
  chmod 0600 "${TMP_ENV}"
  mv "${TMP_ENV}" "${ENV_FILE}"
else
  umask 077
  cat > "${ENV_FILE}" <<EOF
# Managed by deploy/pi/setup-pi.sh (native Pi PostgreSQL on IPv4 loopback)
DATABASE_URL=${NEW_DATABASE_URL}
EOF
  chmod 0600 "${ENV_FILE}"
fi
log "Configured ${ENV_FILE} (mode 0600)."

# 8. Prepare local backup directory
mkdir -p "${BACKUP_DIR}"
chmod 0700 "${BACKUP_DIR}"
log "Backup directory ready: ${BACKUP_DIR}"

# 9. Install Node workspace deps, apply schema migration, and seed if empty
if [[ "${SKIP_NODE}" -eq 0 ]]; then
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "[setup-pi] pnpm is not installed. Install Node.js 22 + pnpm first (see docs/pi-database-setup.md) or pass --skip-node." >&2
    exit 1
  fi

  log "Installing workspace dependencies with NODE_OPTIONS='${NODE_OPTIONS}'..."
  (
    cd "${REPO_ROOT}"
    if [[ -f pnpm-lock.yaml ]]; then
      pnpm install --frozen-lockfile
    else
      pnpm install
    fi
    log "Applying supabase/migrations/001_init.sql..."
    pnpm db:migrate
  )

  SHOW_COUNT="$(psql "${NEW_DATABASE_URL}" -Atqc "SELECT COUNT(*) FROM award_shows;")"
  if [[ "${SHOW_COUNT}" -eq 0 || "${FORCE_SEED}" -eq 1 ]]; then
    log "Seeding initial shows (Critics Choice & Oscars)..."
    (cd "${REPO_ROOT}" && pnpm db:seed)
  else
    log "award_shows already has ${SHOW_COUNT} row(s); skipping db:seed to preserve existing data (use --force-seed to overwrite)."
  fi
fi

# 10. Install easy-to-remember `ao-update` & `ao-scrape` commands on PATH
if [[ -f "${SCRIPT_DIR}/update-pi.sh" ]]; then
  sudo ln -sf "${SCRIPT_DIR}/update-pi.sh" /usr/local/bin/ao-update
  log "Installed global command: ao-update -> ${SCRIPT_DIR}/update-pi.sh"
fi
if [[ -f "${SCRIPT_DIR}/run-poll-and-sync.sh" ]]; then
  sudo ln -sf "${SCRIPT_DIR}/run-poll-and-sync.sh" /usr/local/bin/ao-scrape
  log "Installed global command: ao-scrape -> ${SCRIPT_DIR}/run-poll-and-sync.sh"
fi

# 11. Optionally install nightly compressed backup cron job
if [[ "${INSTALL_CRON}" -eq 1 ]]; then
  CRON_MARKER="# awardsodds-pg-backup"
  CRON_LINE="15 3 * * * BACKUP_DIR=\"${BACKUP_DIR}\" \"${SCRIPT_DIR}/backup-db.sh\" >> \"${BACKUP_DIR}/backup.log\" 2>&1 ${CRON_MARKER}"
  EXISTING_CRON="$(crontab -l 2>/dev/null || true)"
  FILTERED_CRON="$(printf '%s\n' "${EXISTING_CRON}" | grep -Fv "${CRON_MARKER}" || true)"
  {
    [[ -n "${FILTERED_CRON}" ]] && printf '%s\n' "${FILTERED_CRON}"
    printf '%s\n' "${CRON_LINE}"
  } | crontab -
  log "Installed nightly 03:15 backup cron job."
fi

# 12. Run healthcheck
log "Running post-setup healthcheck..."
"${SCRIPT_DIR}/healthcheck.sh"

log "Setup complete!"
log "Pull future updates from any folder anytime with: ao-update"
log "Next: expose Postgres privately over Tailscale with:"
log "  sudo tailscale serve --bg --tcp=5432 tcp://127.0.0.1:5432"
