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

Configure `DATABASE_URL` in `.env` (see `.env.example` or spin up local Postgres with `docker compose up -d`):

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

## Production Cutover Checklist (`2027` → `main`)

1. Set `DATABASE_URL` repository secret in GitHub Settings → Secrets and variables → Actions (optional if committing precompiled `apps/web/public/data/`).
2. In GitHub Settings → Pages, switch **Build and deployment → Source** to **GitHub Actions**.
3. Tag or branch current `main` as `legacy-2026` for archival backup.
4. Merge/fast-forward `2027` into `main` — `deploy.yml` will test, build clean route HTMLs + `CNAME`, and publish live to `https://awardsodds.com`.
