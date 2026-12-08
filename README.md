# awardsodds.com — v5.2 Multi-Show · Pixel Era

Personal, $0/mo awards-season odds tracker comparing real-money prediction markets (**Polymarket**, **Kalshi**) against sportsbooks (**FanDuel**, **DraftKings**, **BetMGM**, **theScore**, **BetOnline**, and more).

> *made for free by a dude. it works though.*

## Architecture & Branch Workflow

- **`2027` branch:** Active clean-rebuild development branch.
- **`main` branch:** Live production branch serving `awardsodds.com` on GitHub Pages. Cutover happens manually once `2027` is ready to launch.
- **Static-only browser boundary:** The Vite + strict TypeScript frontend fetches only compiled static JSON snapshots (`/data/shows.json`, `/data/{show}/board.json`, `/data/{show}/history/{cat}.json`) and never queries exchanges, sportsbooks, or PostgreSQL from the browser.
- **External collector boundary:** Separate R&D prediction-market fetchers and daily Ontario sportsbook bots write directly into the PostgreSQL schema in `supabase/migrations/001_init.sql` and trigger `.github/workflows/deploy.yml` via `workflow_dispatch`.

## Workspace Layout

```text
AwardsOdds/
├── .github/workflows/deploy.yml     # Vitest -> optional Postgres publish -> Vite build -> GitHub Pages
├── apps/web/                        # Vite + strict TypeScript (Locked Pixel Era v4.2 UI)
│   ├── public/CNAME                 # awardsodds.com
│   ├── public/.nojekyll             # Disable Jekyll on GitHub Pages
│   └── public/data/                 # Zod-validated static JSON snapshots
├── deploy/pi/                       # Pi 3B+ (1 GB RAM) native Postgres tuning, setup, backup, restore & healthcheck
├── docs/pi-database-setup.md        # Complete Raspberry Pi 3B+ copy-paste PostgreSQL setup runbook
├── packages/shared/                 # Shared odds math, Discord exporter, Zod schemas & Vitest tests
├── publisher/                       # PostgreSQL migrations, seed/override importer, map-cli & publish.ts
│   └── overrides/                   # Manual JSON snapshots (critics-choice.json, oscars.json)
└── supabase/migrations/001_init.sql # Canonical 9-table PostgreSQL schema
```

## Quick Start

```bash
# 1. Install dependencies
pnpm install

# 2. Run unit tests & strict typechecks
pnpm test
pnpm typecheck

# 3. Start local frontend dev server
pnpm dev

# 4. Build & preview GitHub Pages clean-URL bundle
pnpm --filter web build
pnpm --filter web preview
```

## PostgreSQL & Static Snapshot Publisher Commands

Configure `DATABASE_URL` in `.env` (see `.env.example`, spin up local dev Postgres with `docker compose up -d`, or use native `apt` Postgres on Raspberry Pi via `deploy/pi/setup-pi.sh`):

```bash
# Apply supabase/migrations/001_init.sql
pnpm db:migrate

# Seed 32nd Critics Choice Awards & 99th Oscars (top 8 film categories, zero TV)
pnpm db:seed

# Import manual override JSON file(s) into Postgres
pnpm db:import-override --all

# Inspect & link unmapped bot outcomes into external_mappings
pnpm map:list -- --show oscars
pnpm map:link -- --unmapped-id 1 --contender-id 1

# Compile Postgres tables into Zod-validated static JSON under apps/web/public/data/
pnpm publish:data

# Offline compile directly from publisher/overrides/*.json without Postgres
pnpm --filter @awardsodds/publisher publish:data -- --from-overrides
```

## Raspberry Pi Local PostgreSQL & Delta-Gated Sync (`pnpm pi:sync`)

No cloud Postgres (Neon/Supabase) or inbound Tailscale exposure to GitHub Actions is needed when running **native Debian 12 `apt` PostgreSQL** directly on your **Raspberry Pi 3B+ (1 GB RAM, microSD)** — avoiding Docker's ~120 MB RAM overhead and overlay2 SD wear. See [`docs/pi-database-setup.md`](docs/pi-database-setup.md) for the complete copy-paste runbook.

1. **Provision tuned native PostgreSQL on the Pi** (`127.0.0.1:5432`, using `deploy/pi/99-awardsodds-pi3.conf`):
   ```bash
   ./deploy/pi/setup-pi.sh --install-cron
   ./deploy/pi/healthcheck.sh
   ```
   *(On a 1 GB Pi 3B+, always keep `NODE_OPTIONS="--max-old-space-size=384"` set for `pnpm` / `tsx` commands. `setup-pi.sh` also installs the global `ao-update` command so you can pull future updates from any folder.)*
2. **Expose privately to your PC over Tailscale (zero boot-order fragility):**
   ```bash
   sudo tailscale serve --bg --tcp=5432 tcp://127.0.0.1:5432
   ```
3. **Run R&D bots against local Pi Postgres** (`DATABASE_URL` in `.env` pointing to `127.0.0.1:5432`), writing into `market_snapshots` and `sportsbook_quotes`.
4. **Run delta-gated sync after each bot poll:**
   ```bash
   # On 2027 (pre-launch testing):
   NODE_OPTIONS="--max-old-space-size=384" pnpm pi:sync -- --push

   # On main (post-cutover production):
   ALLOW_MAIN_PUSH=1 NODE_OPTIONS="--max-old-space-size=384" pnpm pi:sync -- --push
   ```
   `pi:sync` compares the newly compiled snapshot against `apps/web/public/data/` and **only commits/pushes (triggering GitHub Pages deploy)** when at least one condition holds:
   - Any contender's market probability moved `>= 1.0%` (`--min-delta 1.0`), **or**
   - Any sportsbook quote (`book:odds`) changed (e.g. daily Ontario FD/DK scrape), **or**
   - Show/category/contender roster changed, **or**
   - Snapshot age reached `>= 6h` (`--max-age-hours 6` heartbeat so the site's `⟳ updated` pill stays fresh).

## Production Cutover Checklist (`2027` → `main`)

1. In GitHub Settings → Pages, switch **Build and deployment → Source** to **GitHub Actions**.
2. Tag or branch current `main` as `legacy-2026` for archival backup.
3. Merge/fast-forward `2027` into `main` — `deploy.yml` will test, build clean route HTMLs with per-show Discord OpenGraph embeds + `CNAME`, and publish live to `https://awardsodds.com`.
