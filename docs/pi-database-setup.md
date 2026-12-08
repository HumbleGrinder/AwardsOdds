# Raspberry Pi 3B+ PostgreSQL Setup Runbook (`2027` Branch)

Lean, single-box PostgreSQL setup engineered specifically for a **Raspberry Pi 3 Model B+ (1 GB RAM, `aarch64`, Debian 12 Bookworm, microSD)** powering `awardsodds.com` v5.2 collectors (Polymarket/Kalshi Python scripts, daily Ontario sportsbook bots) and `pnpm pi:sync -- --push`.

> **Design rule #1:** As few points of failure as humanly possible.  
> Workload is ~2–4 award shows × 8 film categories (~100 contenders), append-only `market_snapshots` every 15–60 min + daily `sportsbook_quotes` (< 100 MB/year). Standard vanilla PostgreSQL with `supabase/migrations/001_init.sql` is all you need — **no TimescaleDB, no PgBouncer, no Docker daemon, no extra background services.**

---

## 0. Architecture Decision: Native Debian 12 `apt` PostgreSQL vs. Docker

| Criteria (1 GB RAM Pi 3B+ on microSD) | Native `apt` PostgreSQL 15 (`systemd`) — **Chosen** | Docker `postgres:16-alpine` (`compose.yml`) |
| :--- | :--- | :--- |
| **Idle RAM overhead** | **~25–45 MB RSS** (Postgres only) | **~145–190 MB RSS** (`dockerd` + `containerd` + shim + Postgres) — wastes ~12–15% of a 1 GB board |
| **Boot & power-loss reliability** | Single `postgresql.service` unit; clean `SIGTERM` checkpoint on shutdown; zero overlay2 mount corruption | Extra `dockerd`/`containerd`/overlay2 layers that can stall or corrupt on sudden Pi power loss |
| **microSD write wear** | Minimal; tuned via `deploy/pi/99-awardsodds-pi3.conf` | Higher: overlay2 copy-up writes, container JSON logs, ~250 MB image unpack churn per upgrade |
| **Admin & backups** | Direct `psql`, `pg_dump`, `pg_restore`, `pg_isready` on host | Requires `docker exec` wrappers and bind-mount permission management |
| **Schema compatibility (`001_init.sql`)** | **100% compatible** (PostgreSQL 15 on Debian 12 Bookworm) | **100% compatible** (PostgreSQL 16 — kept in `compose.yml` for dev/CI machines) |

**Decision:**
- **Raspberry Pi 3B+:** Run **native Debian 12 `apt` PostgreSQL 15** managed by `systemd`, tuned with [`deploy/pi/99-awardsodds-pi3.conf`](../deploy/pi/99-awardsodds-pi3.conf).
- **Local laptop / CI VMs:** Keep [`compose.yml`](../compose.yml) (`postgres:16-alpine`) working cleanly for disposable dev environments.

### Summary of Pi 3B+ Tuning (`deploy/pi/99-awardsodds-pi3.conf`)
- **Zero boot-order fragility:** `listen_addresses = '127.0.0.1'` (Postgres never waits on Wi-Fi or Tailscale at boot).
- **1 GB RAM headroom:** `shared_buffers = 96MB`, `work_mem = 4MB`, `maintenance_work_mem = 32MB`, `max_connections = 20`, `max_parallel_workers_per_gather = 1` — leaves ~750+ MB for OS, page cache, Python collectors, and `tsx`/`pnpm`.
- **microSD longevity:** `checkpoint_timeout = 15min`, `checkpoint_completion_target = 0.9`, `wal_compression = on`, `synchronous_commit = off` + `wal_writer_delay = 500ms`, `autovacuum_max_workers = 1`, `autovacuum_naptime = 5min`. Crash safety stays **ON** (`fsync = on`, `full_page_writes = on`); worst-case on sudden power loss is losing ~1.5s of uncommitted poll rows, with zero database corruption risk.

---

## Step 1: Wipe Legacy V2 Setup Cleanly (Start 100% Fresh)

SSH into your Pi 3B+ as your normal user (e.g., `pi`).

> **Optional safety archive first:** If you want a tarball of anything in `/srv/awardsodds` before deleting it, run:
> ```bash
> sudo tar -czf ~/legacy-v2-awardsodds-backup-$(date +%F).tar.gz /srv/awardsodds 2>/dev/null || true
> ```

### 1.1 Stop and remove legacy `awardsodds` systemd services & timers

```bash
# Inspect any existing awardsodds units/timers first
systemctl list-units --all '*awardsodds*'
systemctl list-unit-files '*awardsodds*'

# Stop and disable any legacy awardsodds services or timers
sudo systemctl stop 'awardsodds*' 2>/dev/null || true
sudo systemctl disable 'awardsodds*' 2>/dev/null || true
sudo rm -f /etc/systemd/system/awardsodds*.service /etc/systemd/system/awardsodds*.timer
sudo systemctl daemon-reload
sudo systemctl reset-failed 2>/dev/null || true
```

### 1.2 Remove legacy Docker containers, volumes, and disable Docker daemon

```bash
# Stop any running compose stack in /srv/awardsodds
if [ -d /srv/awardsodds ] && command -v docker >/dev/null 2>&1; then
  (cd /srv/awardsodds && docker compose down -v --remove-orphans 2>/dev/null || true)
fi

# Stop and remove ALL remaining Docker containers, volumes, networks, and images
if command -v docker >/dev/null 2>&1; then
  docker ps -aq | xargs -r docker rm -f
  docker system prune -af --volumes
fi

# Disable Docker & containerd so they stop consuming ~120 MB RAM at boot
sudo systemctl stop docker.socket docker.service containerd.service 2>/dev/null || true
sudo systemctl disable docker.socket docker.service containerd.service 2>/dev/null || true
```

*(Optional — reclaim ~500 MB on the microSD card by uninstalling Docker completely:)*
```bash
sudo apt-get purge -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin docker.io 2>/dev/null || true
sudo apt-get autoremove -y
```

### 1.3 Clean user crontab & delete legacy `/srv/awardsodds`

```bash
# Check for any old V2 cron jobs (edit with `crontab -e` or clear completely with `crontab -r`)
crontab -l 2>/dev/null || echo "No existing user crontab."

# Remove legacy V2 directory
sudo rm -rf /srv/awardsodds
```

---

## Step 2: Install Base Toolchain on Debian 12 Bookworm (`aarch64`)

### 2.1 Update OS & install native PostgreSQL 15 + Python 3 venv

```bash
sudo apt-get update
sudo apt-get upgrade -y
sudo apt-get install -y \
  git curl ca-certificates gnupg openssl jq \
  postgresql postgresql-client \
  python3 python3-venv python3-pip
```

Verify PostgreSQL 15 installed cleanly:
```bash
psql --version
pg_lsclusters
```

> **Python version note on Debian 12 Bookworm:**  
> Debian 12's `apt` ships **Python 3.11** (`python3-venv`), which runs Polymarket/Kalshi/sportsbook scripts (`psycopg[binary]`, `requests`, `httpx`, etc.) with zero compilation.  
> If any future script specifically requires **Python 3.12**, do **not** compile from source on a Pi 3B+ — install a prebuilt `aarch64` binary in seconds via `uv`:
> ```bash
> curl -LsSf https://astral.sh/uv/install.sh | sh
> source "$HOME/.local/bin/env"
> uv python install 3.12
> ```

### 2.2 Install Node.js 22 (`aarch64`) & `pnpm`

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo npm install -g pnpm@10

node -v   # v22.x
pnpm -v   # 10.x
```

### 2.3 Set 1 GB RAM Node heap cap & cap `journald` microSD log writes

On a 1 GB Pi 3B+, running `pnpm install` or `tsx` without a heap cap can spike memory and trigger the OOM killer. Set a permanent 384 MB V8 heap limit in `~/.bashrc`:

```bash
grep -qxF 'export NODE_OPTIONS="--max-old-space-size=384"' ~/.bashrc || \
  echo 'export NODE_OPTIONS="--max-old-space-size=384"' >> ~/.bashrc
export NODE_OPTIONS="--max-old-space-size=384"
```

Cap systemd journal size so OS logs don't burn microSD write cycles:
```bash
sudo mkdir -p /etc/systemd/journald.conf.d
sudo tee /etc/systemd/journald.conf.d/99-awardsodds-sd.conf >/dev/null <<'EOF'
[Journal]
SystemMaxUse=32M
RuntimeMaxUse=16M
SyncIntervalSec=5m
EOF
sudo systemctl restart systemd-journald
```

Check available RAM & swap (having 512 MB–1 GB swap or zram as an emergency safety net prevents OOM crashes during `pnpm install`):
```bash
free -m
```

### 2.4 Install GitHub CLI (`gh`) & configure Git auth for `pnpm pi:sync -- --push`

```bash
sudo mkdir -p -m 755 /etc/apt/keyrings
curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
  | sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg >/dev/null
sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
  | sudo tee /etc/apt/sources.list.d/github-cli.list >/dev/null
sudo apt-get update
sudo apt-get install -y gh

# Authenticate GitHub CLI (choose HTTPS, authenticate via browser/device code)
gh auth login
gh auth setup-git

# Set git commit identity for automated `pnpm pi:sync -- --push` commits
git config --global user.name "AwardsOdds Pi Bot"
git config --global user.email "awardsodds-pi@users.noreply.github.com"
```

---

## Step 3: Clone `2027` Branch, Tune Postgres, Migrate & Seed

### 3.1 Clone the `2027` branch into `~/AwardsOdds`

```bash
git clone -b 2027 --single-branch https://github.com/HumbleGrinder/AwardsOdds.git ~/AwardsOdds
cd ~/AwardsOdds
git branch --show-current   # MUST output: 2027
```

### 3.2 Recommended Fast Path: Run the Idempotent Setup Script

[`deploy/pi/setup-pi.sh`](../deploy/pi/setup-pi.sh) handles everything in one idempotent command:
1. Installs [`deploy/pi/99-awardsodds-pi3.conf`](../deploy/pi/99-awardsodds-pi3.conf) into `/etc/postgresql/15/main/conf.d/`.
2. Enables & restarts `postgresql.service` bound strictly to `127.0.0.1:5432`.
3. Creates role `awardsodds` (with a random 192-bit hex password), creates database `awardsodds`, and transfers `public` schema ownership (required on PostgreSQL 15+).
4. Writes `~/AwardsOdds/.env` with `chmod 600`.
5. Runs `pnpm install` (with `NODE_OPTIONS="--max-old-space-size=384"`), `pnpm db:migrate`, and `pnpm db:seed` (only if `award_shows` is empty).
6. Installs the global `ao-update` command (`/usr/local/bin/ao-update` → `deploy/pi/update-pi.sh`) so you can pull future updates from any folder.
7. Installs a nightly 03:15 compressed `pg_dump` cron job (14-day retention) into your user crontab (`--install-cron`).
8. Runs [`deploy/pi/healthcheck.sh`](../deploy/pi/healthcheck.sh) to verify all 9 tables.

```bash
cd ~/AwardsOdds
./deploy/pi/setup-pi.sh --install-cron
```

*(Want to print your generated password later to configure DBeaver/DataGrip on your PC? Run `cat ~/AwardsOdds/.env`.)*

<details>
<summary><strong>Manual Step-by-Step Alternative</strong> (if you prefer running each command yourself instead of <code>setup-pi.sh</code>)</summary>

```bash
cd ~/AwardsOdds

# 1. Install Pi 3B+ PostgreSQL drop-in config & restart Postgres
PG_VER="$(pg_lsclusters -h | awk '$2 == "main" {print $1; exit}')"
sudo install -o postgres -g postgres -m 0644 \
  deploy/pi/99-awardsodds-pi3.conf \
  "/etc/postgresql/${PG_VER}/main/conf.d/99-awardsodds-pi3.conf"
sudo systemctl enable --now postgresql
sudo systemctl restart postgresql
pg_isready -h 127.0.0.1 -p 5432

# 2. Generate a strong URL-safe password & create role + database + PG 15 public schema ownership
DB_PASS="$(openssl rand -hex 24)"
sudo -u postgres psql -v ON_ERROR_STOP=1 -v db_pass="${DB_PASS}" <<'SQL'
SELECT format('CREATE ROLE awardsodds WITH LOGIN PASSWORD %L', :'db_pass') \gexec
CREATE DATABASE awardsodds OWNER awardsodds ENCODING 'UTF8';
SQL
sudo -u postgres psql -d awardsodds -v ON_ERROR_STOP=1 -c "ALTER SCHEMA public OWNER TO awardsodds;"

# 3. Write .env (chmod 600) using IPv4 127.0.0.1 to avoid IPv6 ::1 mismatch
umask 077
printf 'DATABASE_URL=postgresql://awardsodds:%s@127.0.0.1:5432/awardsodds\n' "${DB_PASS}" > ~/AwardsOdds/.env
chmod 600 ~/AwardsOdds/.env

# 4. Install dependencies (with 384 MB RAM cap), apply 001_init.sql, and seed initial shows
NODE_OPTIONS="--max-old-space-size=384" pnpm install
NODE_OPTIONS="--max-old-space-size=384" pnpm db:migrate
NODE_OPTIONS="--max-old-space-size=384" pnpm db:seed

# 5. Add nightly 03:15 compressed backup cron (14-day retention)
mkdir -p ~/backups/awardsodds && chmod 700 ~/backups/awardsodds
(crontab -l 2>/dev/null; echo "15 3 * * * ${HOME}/AwardsOdds/deploy/pi/backup-db.sh >> ${HOME}/backups/awardsodds/backup.log 2>&1 # awardsodds-pg-backup") | crontab -
```

</details>

### 3.3 Verify Publisher & Backup Scripts on the Pi

```bash
cd ~/AwardsOdds

# 1. Verify PostgreSQL, Pi 3B+ tuning, and all 9 tables
./deploy/pi/healthcheck.sh

# 2. Test compiling static JSON snapshots from local Pi Postgres
NODE_OPTIONS="--max-old-space-size=384" pnpm publish:data

# 3. Dry-run delta-gated sync (no --push yet)
NODE_OPTIONS="--max-old-space-size=384" pnpm pi:sync

# 4. Test compressed backup archive + integrity check
./deploy/pi/backup-db.sh
ls -lh ~/backups/awardsodds/
```

When your bots are running and you want to push updates to branch `2027`:
```bash
NODE_OPTIONS="--max-old-space-size=384" pnpm pi:sync -- --push
```

---

## Step 4: Zero-Fragility Private Tailscale Access from Your PC

### Why we do NOT hard-bind a `100.x.y.z` IP in `postgresql.conf`
If `postgresql.conf` lists `listen_addresses = '127.0.0.1,100.x.y.z'` and the Pi reboots before Wi-Fi or `tailscaled` brings up `tailscale0`, PostgreSQL can fail to bind that address or require fragile `systemd` unit overrides.

Instead, PostgreSQL stays bound **strictly to `127.0.0.1:5432`**, so local Python/Node jobs always work even completely offline — and Tailscale proxies TCP port `5432` privately over your Tailnet.

### Verify password authentication is enforced on `127.0.0.1`
Because `tailscale serve` proxies incoming Tailnet TCP connections to `127.0.0.1:5432`, PostgreSQL sees those connections arriving from `127.0.0.1`. Confirm Debian's default `scram-sha-256` rule is active (never `trust`):

```bash
PG_VER="$(pg_lsclusters -h | awk '$2 == "main" {print $1; exit}')"
sudo grep -E '^host\s+all\s+all\s+127\.0\.0\.1/32' "/etc/postgresql/${PG_VER}/main/pg_hba.conf"
# Expected output:
# host    all             all             127.0.0.1/32            scram-sha-256
```

### Option A (Recommended): 1-Line Persistent Tailscale TCP Serve

Run once on the Pi (persists automatically across reboots inside Tailscale's own state; **private to your Tailnet only**, never exposed to the public internet):

```bash
sudo tailscale serve --bg --tcp=5432 tcp://127.0.0.1:5432
tailscale serve status
```

Find your Pi's Tailscale DNS name (or `100.x.y.z` IP):
```bash
tailscale status --self
```

Now connect from your **Desktop PC** (via `psql`, DBeaver, DataGrip, pgAdmin, or Python):
```bash
psql "postgresql://awardsodds:<PASSWORD_FROM_DOT_ENV>@<pi-tailscale-hostname>:5432/awardsodds"
```

*(To turn off Tailscale TCP proxying later: `sudo tailscale serve --tcp=5432 off`.)*

### Option B (Zero-Config Fallback): SSH Port Forward

Works on any Tailnet even if Tailscale Serve is not enabled in your Tailscale admin console. Run on your **Desktop PC**:

```bash
# Forward local PC port 5432 -> Pi 127.0.0.1:5432
# (Use 5433:127.0.0.1:5432 if your PC already runs a local Postgres on 5432)
ssh -N -L 5432:127.0.0.1:5432 <pi-user>@<pi-tailscale-hostname>
```

Then connect your PC SQL client to `127.0.0.1:5432` (database `awardsodds`, user `awardsodds`, password from `~/AwardsOdds/.env`).

---

## Final Verification Checklist (All 9 Tables in `001_init.sql`)

Run from either the Pi (using `~/AwardsOdds/.env`) or your Desktop PC (replacing the connection URI):

```bash
set -a && source ~/AwardsOdds/.env && set +a
psql "$DATABASE_URL" -c "\dt" -c "
SELECT table_name,
       (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int AS rows
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name;
"
```

Confirm **all 9 canonical tables** appear:
1. `award_shows`
2. `catalysts`
3. `categories`
4. `contenders`
5. `external_mappings`
6. `ingest_runs`
7. `market_snapshots`
8. `sportsbook_quotes`
9. `unmapped_outcomes`

And verify your Pi 3B+ tuning settings are active:
```bash
psql "$DATABASE_URL" -c "
SELECT name, setting, unit
FROM pg_settings
WHERE name IN (
  'listen_addresses', 'max_connections', 'shared_buffers', 'work_mem',
  'maintenance_work_mem', 'synchronous_commit', 'wal_compression',
  'checkpoint_timeout', 'autovacuum_max_workers'
)
ORDER BY name;
"
```

---

## Daily Operations & Recovery Cheatsheet

| Task | Command |
| :--- | :--- |
| Pull latest `2027` updates (from any folder) | `ao-update` |
| Preview incoming updates without pulling | `ao-update --check` |
| Healthcheck (DB + 9 tables + RAM/disk) | `~/AwardsOdds/deploy/pi/healthcheck.sh` |
| Manual compressed backup | `~/AwardsOdds/deploy/pi/backup-db.sh` |
| Restore latest verified backup | `~/AwardsOdds/deploy/pi/restore-db.sh --latest` |
| Restore specific archive | `~/AwardsOdds/deploy/pi/restore-db.sh ~/backups/awardsodds/awardsodds_YYYYMMDD_HHMMSSZ.dump` |
| Run delta-gated sync & push to `2027` | `NODE_OPTIONS="--max-old-space-size=384" pnpm --dir ~/AwardsOdds pi:sync -- --push` |
| Inspect unmapped bot outcomes | `NODE_OPTIONS="--max-old-space-size=384" pnpm --dir ~/AwardsOdds map:list -- --show oscars` |
| Check Postgres service logs | `sudo journalctl -u postgresql -n 50 --no-pager` |
| Check backup cron logs | `tail -n 30 ~/backups/awardsodds/backup.log` |

### Connecting Python Polymarket / Kalshi / Sportsbook Scripts

Create a lightweight virtual environment for your collectors:
```bash
python3 -m venv ~/bots-venv
~/bots-venv/bin/pip install --upgrade pip "psycopg[binary]" python-dotenv requests
```

In your Python scripts, load `DATABASE_URL` directly from `~/AwardsOdds/.env` (connects over `127.0.0.1:5432` with zero hardcoded secrets):
```python
import os
from dotenv import load_dotenv
import psycopg

load_dotenv(os.path.expanduser("~/AwardsOdds/.env"))
with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    with conn.cursor() as cur:
        cur.execute("SELECT slug, status FROM award_shows ORDER BY sort_order;")
        print(cur.fetchall())
```
