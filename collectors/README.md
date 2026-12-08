# AwardsOdds Collectors (`2027` Branch)

Lean, single-shot Python 3.11+ collectors for **Polymarket** (Gamma public API) and **Kalshi** (Trade API v2 public endpoints), designed for a 1 GB RAM **Raspberry Pi 3 Model B+** running native PostgreSQL 15.

---

## 1. Setup on the Raspberry Pi

Pull the latest `2027` changes and create/update `~/bots-venv`:

```bash
ao-update
python3 -m venv ~/bots-venv
~/bots-venv/bin/pip install --upgrade pip
~/bots-venv/bin/pip install -r ~/AwardsOdds/collectors/requirements.txt
```

*(Future `ao-update` runs automatically sync `~/bots-venv` whenever `collectors/requirements.txt` changes.)*

---

## 2. Going Live Cleanly (Bootstrap Real 2027 Contenders)

### Step A — Reset Seeded Placeholder Data
- For `oscars` (`phase: "open"`), keep canonical contenders or wipe mock snapshots first:
  ```bash
  cd ~/AwardsOdds
  NODE_OPTIONS="--max-old-space-size=384" pnpm db:clear-mock -- --show oscars --confirm
  ```
- For `critics-choice` (`phase: "locked"`), wipe the guessed seed contenders (`--include-contenders`) so you can bootstrap today's real official nominees cleanly:
  ```bash
  NODE_OPTIONS="--max-old-space-size=384" pnpm db:clear-mock -- --show critics-choice --include-contenders --confirm
  ~/bots-venv/bin/python collectors/poll.py --show critics-choice --bootstrap-locked --verbose
  ```

### Step B — Open-Field Auto-Onboarding (`oscars`)
In `collectors/markets.json`, `oscars` sets `"auto_add_min_prob_pct": 2.0` and `"quarantine_min_prob_pct": 1.5`:
- Emerging contenders `>= 2.0%` auto-create their canonical `contenders` row, bind **both** Polymarket and Kalshi via `external_mappings` (including cross-exchange aliases like `"La Bola Negra"` ↔ `"The Black Ball"`), and record `market_snapshots` immediately.
- Outcomes in `[1.5%, 2.0%)` land in `unmapped_outcomes` for review.
- Noise tail `< 1.5%` and ignored labels (`"Other"`, `"Field"`, `"Tie"`, etc.) are skipped silently.
- Deactivated contenders (`is_active = FALSE`) are never resurrected on future polls.

---

## 3. Manual Poll & Mapping Commands

```bash
# Test live APIs without touching PostgreSQL
~/bots-venv/bin/python collectors/poll.py --dry-run --no-db --verbose

# Dry-run matching against local PostgreSQL
~/bots-venv/bin/python collectors/poll.py --dry-run --verbose

# Live poll (batched market_snapshots, auto-links, unmapped_outcomes, ingest_runs)
~/bots-venv/bin/python collectors/poll.py --verbose
```

Manage quarantined outcomes manually when needed:
```bash
NODE_OPTIONS="--max-old-space-size=384" pnpm map:list -- --show oscars
NODE_OPTIONS="--max-old-space-size=384" pnpm map:link -- --unmapped-id 12 --contender-id 5
NODE_OPTIONS="--max-old-space-size=384" pnpm map:promote -- --unmapped-id 15 --film-sub "Director · Studio"
NODE_OPTIONS="--max-old-space-size=384" pnpm map:ignore -- --unmapped-id 18,19
```

---

## 4. Background 30-Minute DB-Only Scheduling (`systemd` Timer)

Once manual dry-runs look clean, install the 30-minute DB-only timer (`run-poll-and-sync.sh --no-sync` — writes snapshots into PostgreSQL every 30 min with **zero automatic git pushes**):

```bash
cd ~/AwardsOdds
./deploy/pi/install-poll-timer.sh
```

Useful operational commands:
```bash
# Trigger one immediate poll via systemd
sudo systemctl start awardsodds-poll.service

# Watch collector logs
sudo journalctl -u awardsodds-poll.service -n 50 -f

# Check timer schedule
systemctl list-timers --all awardsodds-poll.timer

# Remove timer cleanly
./deploy/pi/install-poll-timer.sh --uninstall
```

*(When you explicitly want to compile and push static JSON snapshots to `2027`, run `NODE_OPTIONS="--max-old-space-size=384" pnpm pi:sync -- --push` or `./deploy/pi/run-poll-and-sync.sh --push`.)*

---

## 5. Adding Slugs/Tickers & Nomination-Day Transition

- **Polymarket:** Copy event slugs directly from live URLs into `collectors/markets.json`.
- **Kalshi:** Set `event_ticker` (or `series_ticker`) only for categories that exist on Kalshi; leave unsupported ones `null`.
- **Pre-nom (`"phase": "open"`) → Official Nominees (`"phase": "locked"`):**
  1. Deactivate non-nominated contenders (`UPDATE contenders SET is_active = FALSE WHERE ...`).
  2. Set `"phase": "locked"`, `"auto_add_min_prob_pct": null`, and `"quarantine_min_prob_pct": 0.0` in `collectors/markets.json`.
