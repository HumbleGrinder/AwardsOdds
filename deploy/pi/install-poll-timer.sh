#!/usr/bin/env bash
# =============================================================================
# awardsodds.com v5.2 — Install/Uninstall 30-Min DB-Only Collector Timer
# =============================================================================
# Installs awardsodds-poll.service (rendered from template for the current user)
# and awardsodds-poll.timer into /etc/systemd/system/, then enables & starts the
# timer. Runs in DB-only mode (--no-sync) so it NEVER pushes git commits.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

SERVICE_TEMPLATE="${SCRIPT_DIR}/awardsodds-poll.service.template"
TIMER_SRC="${SCRIPT_DIR}/awardsodds-poll.timer"
RUNNER_SCRIPT="${SCRIPT_DIR}/run-poll-and-sync.sh"

SYSTEMD_DIR="/etc/systemd/system"
SERVICE_DST="${SYSTEMD_DIR}/awardsodds-poll.service"
TIMER_DST="${SYSTEMD_DIR}/awardsodds-poll.timer"

UNINSTALL=0

usage() {
  cat <<'EOF'
Usage: ./deploy/pi/install-poll-timer.sh [options]

Options:
  --uninstall, --remove   Stop, disable, and remove awardsodds-poll service & timer
  -h, --help              Show this help text
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --uninstall|--remove)
      UNINSTALL=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "[install-poll-timer] Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

if [[ "${EUID}" -eq 0 ]]; then
  echo "[install-poll-timer] Run as your normal user (not root). sudo is invoked only where needed." >&2
  exit 1
fi

if [[ "${UNINSTALL}" -eq 1 ]]; then
  echo "[install-poll-timer] Stopping and disabling awardsodds-poll.timer..."
  sudo systemctl disable --now awardsodds-poll.timer 2>/dev/null || true
  sudo systemctl stop awardsodds-poll.service 2>/dev/null || true
  sudo rm -f "${SERVICE_DST}" "${TIMER_DST}"
  sudo systemctl daemon-reload
  sudo systemctl reset-failed 2>/dev/null || true
  echo "[install-poll-timer] Removed awardsodds-poll.service and awardsodds-poll.timer."
  exit 0
fi

for f in "${SERVICE_TEMPLATE}" "${TIMER_SRC}" "${RUNNER_SCRIPT}"; do
  if [[ ! -f "${f}" ]]; then
    echo "[install-poll-timer] Missing required file: ${f}" >&2
    exit 1
  fi
done

VENV_PY="${BOTS_VENV:-${HOME}/bots-venv}/bin/python"
if [[ ! -x "${VENV_PY}" ]]; then
  echo "[install-poll-timer] WARNING: ${VENV_PY} not found; runner will fall back to system python3." >&2
fi

RUN_USER="$(id -un)"
RUN_GROUP="$(id -gn)"

TMP_SERVICE="$(mktemp)"
trap 'rm -f "${TMP_SERVICE}"' EXIT

while IFS= read -r line || [[ -n "${line}" ]]; do
  line="${line//__USER__/${RUN_USER}}"
  line="${line//__GROUP__/${RUN_GROUP}}"
  line="${line//__HOME__/${HOME}}"
  line="${line//__REPO_ROOT__/${REPO_ROOT}}"
  printf '%s\n' "${line}" >> "${TMP_SERVICE}"
done < "${SERVICE_TEMPLATE}"

sudo install -o root -g root -m 0644 "${TMP_SERVICE}" "${SERVICE_DST}"
sudo install -o root -g root -m 0644 "${TIMER_SRC}" "${TIMER_DST}"

sudo systemctl daemon-reload
sudo systemctl enable --now awardsodds-poll.timer

echo ""
systemctl list-timers --all awardsodds-poll.timer --no-pager || true
echo ""
echo "[install-poll-timer] Installed & enabled (DB-only every 30m + 60s jitter; no git pushes)."
echo "  Run once immediately : sudo systemctl start awardsodds-poll.service"
echo "  Tail collector logs  : sudo journalctl -u awardsodds-poll.service -n 50 -f"
echo "  Uninstall later      : ${SCRIPT_DIR}/install-poll-timer.sh --uninstall"
