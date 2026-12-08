# AwardsOdds Collectors (`2027` Branch)

Lean, single-shot Python 3.11+ collectors for **Polymarket** (Gamma public API) and **Kalshi** (Trade API v2 public endpoints), designed for a 1 GB RAM **Raspberry Pi 3 Model B+** running native PostgreSQL 15.

> **Manual-first rule:** No cron job or `systemd` timer is enabled by default. Run manually while testing slugs, verifying mappings, and tuning thresholds.

---

## 1. Setup on the Raspberry Pi

Pull the latest `2027` changes and create/update `~/bots-venv`:

```bash
ao-update
python3 -m venv ~/bots-venv
~/bots-venv/bin/pip install --upgrade pip
~/bots-venv/bin/pip install -r ~/AwardsOdds/collectors/requirements.txt
```

*(Future `ao-update` runs will automatically sync `~/bots-venv` whenever `collectors/requirements.txt` changes.)*

---

## 2. Going Live Cleanly (Clearing Seeded Mock Data)

Before collecting live odds, inspect and wipe the placeholder snapshots/quotes seeded by `pnpm db:seed` (preserves `award_shows`, `categories`, `catalysts`, and your canonical `contenders` roster):

```bash
cd ~/AwardsOdds

# 1. Dry-run preview (makes zero DB changes)
NODE_OPTIONS="--max-old-space-size=384" pnpm db:clear-mock -- --show oscars

# 2. Confirm wipe of mock snapshots/quotes/unmapped rows for Oscars
NODE_OPTIONS="--max-old-space-size=384" pnpm db:clear-mock -- --show oscars --confirm
```

---

## 3. Manual Poll & Mapping Workflow

### Test Live APIs Without Touching PostgreSQL
```bash
~/bots-venv/bin/python collectors/poll.py --dry-run --no-db --verbose
```

### Dry-Run Against Local PostgreSQL Matching Rules
```bash
~/bots-venv/bin/python collectors/poll.py --dry-run --verbose
```

### Run Live Poll (Writes Batched `market_snapshots`, Auto-Links, `unmapped_outcomes`, `ingest_runs`)
```bash
~/bots-venv/bin/python collectors/poll.py
```

Useful flags:
- `--show oscars` — poll a single show
- `--source polymarket` / `--source kalshi` — poll a single exchange
- `--force-write` — bypass the `0.30%` / `4h` snapshot write deduplicator
- `--verbose` — print detailed fetch & resolution counts

### Curate Unmapped Outcomes (Quarantine Queue)
```bash
# List unresolved outcomes + canonical contenders
NODE_OPTIONS="--max-old-space-size=384" pnpm map:list -- --show oscars

# Option A: Link to an existing contender
NODE_OPTIONS="--max-old-space-size=384" pnpm map:link -- --unmapped-id 12 --contender-id 5

# Option B: Promote an emerging pre-nom contender into `contenders` + auto-link
NODE_OPTIONS="--max-old-space-size=384" pnpm map:promote -- --unmapped-id 15 --film-sub "Director · Studio"

# Option C: Permanently mute noise ("Other", "Field", longshots)
NODE_OPTIONS="--max-old-space-size=384" pnpm map:ignore -- --unmapped-id 18,19
```

---

## 4. Sequential Poll + Static JSON Sync (`pi:sync`)

Use `deploy/pi/run-poll-and-sync.sh` so Python exits completely before Node (`NODE_OPTIONS="--max-old-space-size=384"`) boots:

```bash
# Compile static JSON locally (no git push)
~/AwardsOdds/deploy/pi/run-poll-and-sync.sh --show oscars

# Compile and push snapshots to branch 2027
~/AwardsOdds/deploy/pi/run-poll-and-sync.sh --show oscars --push
```

---

## 5. Adding Slugs/Tickers & Nomination-Day Transition

- **Adding Polymarket events:** Copy the event slug directly from the live Polymarket URL (do not guess slugs) and set `"polymarket": { "event_slug": "..." }` in [`collectors/markets.json`](./markets.json).
- **Adding Kalshi markets:** Set `"kalshi": { "event_ticker": "..." }` (or `"series_ticker": "..."`) only for categories that actually exist on Kalshi; leave unsupported categories as `null`.
- **Pre-nom (`"phase": "open"`) → Official Nominees (`"phase": "locked"`):**
  1. Deactivate non-nominated contenders (`UPDATE contenders SET is_active = FALSE WHERE ...`). Already-mapped eliminated contenders are silently skipped on future polls while retaining historical chart data.
  2. Promote any surprise nominees via `pnpm map:promote`.
  3. Set `"phase": "locked"` and `"quarantine_min_prob_pct": 0.0` for that show in `collectors/markets.json`.
