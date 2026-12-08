# awardsodds.com — Production Engineering Handoff (v5.2 Multi-Show · GitHub Pages · Pixel Era)

> **Purpose:** Complete, self-contained product, design, multi-show routing, frontend, PostgreSQL, static JSON publisher, and GitHub Pages deployment specification for **Google Antigravity** to build `awardsodds.com` cleanly, cheaply ($0/mo), and bug-free inside the existing `AwardsOdds` repository.

## 0. Master Kickoff Prompt for Google Antigravity

Paste this directive alongside this file when initializing the Antigravity workspace:

```
Read `awardsodds_antigravity_handoff.md` in full before writing any code.
Build `awardsodds.com` strictly following the Locked Design System (Pixel Era v4.2),
the Multi-Show Launch Hub (`/`) + per-show board pages (`/{show-slug}`),
the PostgreSQL schema, the static JSON snapshot compiler (`publish.ts`),
and the GitHub Pages deployment setup.

Repository & Branch Rules (CRITICAL):
- Repository: `AwardsOdds` (currently hosting live `awardsodds.com` via GitHub Pages).
- Active development branch: `2027` (clean rebuild branch). Do ALL work exclusively on `2027`.
- Production branch: `main` (serves the current live `awardsodds.com` site). NEVER commit to,
  force-push, or modify `main` during development. Cutover to `main` happens manually once `2027`
  is verified and ready to launch.
- Include `apps/web/public/CNAME` containing `awardsodds.com` so the custom domain stays bound
  automatically on GitHub Pages cutover.

Strict Scope Boundary:
- BUILD IN THIS WORKSPACE: The Vite + TypeScript frontend (`/` Launch Hub, `/{show-slug}` Cinema
  and Terminal views, Chart Modal, Discord copy, Phase 2 full table), shared odds math + Zod schemas,
  PostgreSQL migrations (`001_init.sql`), seed/manual-override tooling, the Postgres -> static JSON
  publisher (`publish.ts`), and the GitHub Actions GitHub Pages workflow.
- DO NOT BUILD SCRAPERS OR COLLECTOR BOTS HERE: Prediction market API fetchers (Polymarket/Kalshi)
  and daily sportsbook bots (starting with Ontario FanDuel and Ontario DraftKings awards pages)
  will be built in a separate R&D project and will write directly into the Postgres tables defined
  in Section 7. Design clean DB write boundaries and JSON contracts so those bots plug right in.

Execution rules:
1. Launch with `/` (Splash Hub) and `/critics-choice` first, followed immediately by `/oscars`
   (99th Academy Awards, 2027-03-14). Both shows track film categories only (top 6–8 Oscar-aligned
   categories; zero TV categories).
2. Preserve all exact CSS tokens, sharp corners (border-radius: 0), Silkscreen/VT323 typography,
   the canonical BOOKS registry, Cinema/Terminal view parity, Terminal [% | American] toggle,
   and the exact Discord plain-text copy format.
3. Keep portraits strictly as the lightweight inline SVG pixel-art placeholder (`headshot(i)` +
   `FILTERS` cycling). Skip all external photo/TMDB fetching.
4. Target GitHub Pages clean-URL routing: configure Vite with `base: "/"` and emit static route
   entry HTML copies (`dist/critics-choice/index.html`, `dist/oscars/index.html`, and `dist/404.html`)
   so direct loads and Discord links to `/critics-choice` and `/oscars` return HTTP 200 cleanly.
5. The browser frontend must ONLY fetch static JSON snapshots (`/data/shows.json`,
   `/data/{show}/board.json`, `/data/{show}/history/{cat}.json`) and must NEVER call exchanges,
   sportsbooks, or Postgres directly.
6. Use Vite + strict TypeScript (zero heavy UI frameworks) with Zod validation and Vitest unit tests
   for odds math, outlier ranking, and Discord export.
```

## 1. Product Identity, Voice & Multi-Show Strategy

* **Product:** `awardsodds.com` — personal, free awards-season odds tracker built for friends in Discord.
* **Vibe:** *A dude made it for fun and free, and it works extremely well.*
* **Copy tone:** Feral, minimal, and punchy (`sup dude`, `the big one`, `copied — go flex in discord`, `made for free by a dude. it works though.`). Every interactive control stays sharp and deliberate.
* **Multi-show isolation:** Each award show gets its own dedicated webpage (`/{show-slug}`) sharing the exact same Cinema/Terminal layout and features, keeping categories, movers, outliers, and charts completely isolated per show.
* **Film-only scope (zero TV categories):** Both Critics Choice and Oscars launch strictly with the **top 6–8 headline film categories**:
  1. Best Picture (`best-picture`)
  2. Best Director (`best-director`)
  3. Best Actor (`best-actor`)
  4. Best Actress (`best-actress`)
  5. Best Supporting Actor (`best-supporting-actor`)
  6. Best Supporting Actress (`best-supporting-actress`)
  7. Best Original Screenplay (`best-original-screenplay`) — optional 7th
  8. Best Adapted Screenplay (`best-adapted-screenplay`) — optional 8th
* **Launch rollout order:**
  1. **Launch Hub (`/`):** Arcade-style splash page listing award shows with live countdown timers and board pulse stats.
  2. **First live show (`/critics-choice`):** Critics Choice Awards (film categories only).
  3. **Second live show (`/oscars`):** 99th Academy Awards (`2027-03-14`, matching top 6–8 film categories).
  4. **Future shows:** Adding Golden Globes, BAFTA, or SAG requires inserting rows into `award_shows` + `categories`, with zero frontend code changes.
* **Static-frontend architecture:** External bots (built separately) write into PostgreSQL; `publish.ts` compiles atomic static JSON files served from **GitHub Pages** so the frontend stays instant and costs $0/mo.

## 2. Locked Design System (Pixel Era v4.2)

### 2.1 Color Tokens (Exact)

```css
:root {
  --bg:    #230912; /* Deep burgundy wine canvas */
  --card:  #2f0e1a; /* Elevated card/table surface */
  --line:  #5c2340; /* Chunky borders & dividers */
  --txt:   #ffeef4; /* Warm white-pink primary text */
  --mut:   #c48fa8; /* Dusty rose secondary/muted text */
  --gold:  #6ef3c5; /* Neon mint primary accent (leaders, best price, active tabs) */
  --gold2: #a7f3d0; /* Soft mint secondary highlight */
  --pink:  #ff6ec7; /* Hot pink brand, bars, dividers, section stars */
  --lav:   #c4b5fd; /* Lavender (Kalshi chart series) */
  --cyan:  #7dd3fc; /* Cyan (Polymarket chart series) */
  --green: #6ef3c5; /* Positive 24h moves & LONG outliers */
  --red:   #ff8fa3; /* Negative 24h moves & SHORT outliers */
}
```

### 2.2 Typography (Exact)

* **Display / Headers / Labels / Big Numbers:** `Silkscreen` (`400`, `700`), fallback `"Press Start 2P", monospace`
* **Body / Tables / Chips / Chart Axis:** `VT323`, fallback `ui-monospace, SFMono-Regular, Menlo, monospace` (`19px` base, `1.35` line-height)
* Load via Google Fonts (`display=swap`) or self-host WOFF2 in `/public/fonts/`.

### 2.3 Hard Visual Constraints

* `border-radius: 0` everywhere — zero rounded corners on buttons, pills, tables, cards, modals, badges, or chart containers.
* Chunky `2px–3px` solid borders and hard offset black shadows (`3px 3px 0 #000` to `8px 8px 0 #000`).
* Subtle fixed CRT scanlines overlay (`body::after`, `pointer-events: none`, `z-index: 999`, `opacity: .4`, `repeating-linear-gradient(0deg, rgba(0,0,0,.16) 0 1px, transparent 1px 3px)`).
* Zero decorative pills, zero tiny tracked-out uppercase SaaS labels, zero black-and-gold themes, zero flat grey cards.
* **Portraits (Locked Placeholder Rule):** Keep the lightweight inline SVG pixel-art portrait (`headshot(i)` + cycling CSS `FILTERS` + `image-rendering: pixelated`) for person categories (Director, Actor, Actress, Supporting Actor, Supporting Actress) and the wine gradient typographic box (`phbg` / `phbox`) for film categories (Picture, Screenplays). Skip all external photo/TMDB fetching.

### 2.4 Canonical `BOOKS` Badge Color Registry (Do Not Alter)

```ts
export interface BookStyle {
  a: string; // Badge abbreviation
  c: string; // Background hex
  t: string; // Text hex
}

export const BOOKS: Record<string, BookStyle> = {
  "FanDuel":    { a: "FD",  c: "#2b8cff", t: "#fff" },
  "DraftKings": { a: "DK",  c: "#3ecf4e", t: "#0b0b0d" },
  "BetMGM":     { a: "MGM", c: "#c9a227", t: "#141414" },
  "theScore":   { a: "SCR", c: "#e53935", t: "#fff" },
  "BetOnline":  { a: "BOL", c: "#9aa0a6", t: "#141414" },
  "PointsBet":  { a: "PB",  c: "#ffdd00", t: "#141414" },
  "Betano":     { a: "BET", c: "#ff6a00", t: "#fff" },
  "Kambi":      { a: "KAM", c: "#e8e8ee", t: "#141414" },
  "Bookmaker":  { a: "BM",  c: "#8b3dff", t: "#fff" },
  "Polymarket": { a: "P",   c: "#4c82fb", t: "#fff" },
  "Kalshi":     { a: "K",   c: "#00d084", t: "#0b0b0d" },
};
```

Fallback for any unmapped book: `{ a: book.slice(0, 3).toUpperCase(), c: "#555", t: "#fff" }`.

## 3. Complete Frontend UI & GitHub Pages Routing Specification

### 3.1 Clean URL Routing on GitHub Pages

GitHub Pages serves static files directly and ignores `_redirects` files. Configure Vite (`base: "/"`) with a lightweight `closeBundle` build plugin that copies the built `dist/index.html` into:
* `dist/critics-choice/index.html` (HTTP 200 on direct visits and Discord embeds)
* `dist/critics-choice/table/index.html`
* `dist/oscars/index.html`
* `dist/oscars/table/index.html`
* `dist/404.html` (SPA fallback for any future show slug added via `shows.json` before a rebuild)

Also include `apps/web/public/CNAME` containing exactly:
```text
awardsodds.com
```
And `apps/web/public/.nojekyll` (empty file) so GitHub Pages skips Jekyll processing.

**Client-side routes (History API, normalize trailing slashes):**
* `/` → **Award Show Launch Hub (Splash Page)** — loads `/data/shows.json`
* `/{show-slug}` (e.g., `/critics-choice`, `/oscars`) → **Dedicated Show Board** (Cinema & Terminal views) — loads `/data/{show-slug}/board.json`
* `/{show-slug}/table` → **Full Book Matrix** for that show
* Query param `?view=terminal` or `?view=cinema` persists in the URL so Discord links open straight into the sender's chosen view.

### 3.2 Launch Hub / Splash Page (`/`)

Matches the exact Pixel Era aesthetic with an arcade "SELECT BOARD" hub:
1. **Topbar:**
   * Brand: `sup dude` (`Silkscreen`, `--pink`, blinking `▮` cursor).
   * Right meta: subtle season pill (`99th awards season`) + quick-jump `.goldbtn` to the soonest live show.
2. **Hero Header:**
   * Pixel title: `AWARDS ODDS · SELECT BOARD`
   * Sub-line: `> real-money markets vs sportsbooks. pick a show, spot the misprices.`
3. **Award Show Grid (2-column desktop, 1-column mobile):**
   Each show renders as a chunky Pixel Era card (`3px solid var(--line)`, `6px 6px 0 #000` shadow; `LIVE` cards highlight `--gold` on hover with corner viewfinder accents):
   * **Header Row:** Show name (`32nd Critics Choice Awards`, `99th Oscars`) and sharp status tag (`LIVE`, `SOON`, `FINAL`).
   * **Live Countdown Box:** Chunky dark-wine inset display ticking down live (`T-34d · 07h 14m` when < 60 days out, or `T-103d` when further out) plus ceremony date (`Jan 2027`, `Mar 14, 2027`).
   * **Board Pulse (for `LIVE` shows):**
     * Category count (`6 film categories tracked` / `8 film categories tracked`)
     * Headline Best Picture leader + probability (`★ Leader: One Battle After Another · 38%`)
     * Widest active outlier tease (`💸 Top outlier: +185 FD · 6.3% off poly`)
     * Last updated badge (`⟳ updated 4h ago`)
   * **Action Footer:** Full-width neon mint button `▶ ENTER BOARD` (routes to `/{show-slug}`). Muted disabled button `LOCKED · OPENING SOON` for upcoming shows.
4. **Footer:** `awardsodds.com · v5.2 pixel era · made for free by a dude. it works though.`

### 3.3 Show Board Topbar (`/{show-slug}`)

* **Brand:** `sup dude` (clicking navigates back to `/` Launch Hub).
* **Show Switcher:** Compact chunky switcher (`← shows` + current show selector `Critics Choice ▾`) for 1-click jumps between live shows without mixing data.
* **View Switcher:** `A · Cinema` (default) | `B · Terminal`.
* **Meta Pills (right-aligned):**
  1. `🕒 T-{days}d` — computed client-side in local calendar days until the *active show's* `ceremonyDate`.
  2. `⟳ {age}` — smart relative age from `board.generatedAt` (`14m ago`, `6h ago`, `1d ago`). Flag stale past `staleAfterHours` (default `30h` for daily sportsbook cadence) with a `--red` border tint and exact timestamp tooltip.
  3. `⧉ copy the board` — neon mint `.goldbtn` (`4px 4px 0 #000`).

### 3.4 Variant A — Cinema View (`/{show-slug}`)

1. **Movers Rail (`★ 🔥 movers · last 24h`):** Horizontal scrollable chips showing `🚀`/`📉`, contender name, colored `▲ +X.X%` / `▼ -X.X%`, and category subtitle.
2. **Category Sections (6–8 film categories):**
   * `h2.cat` title + full-width `3px` `--pink` underline + `> subtitle` line.
   * **Hero Stage (`16:9`, `max-height: 480px`, `3px solid var(--line)`):**
     * Inline SVG pixel-art portrait (`headshot(ci)`) with cycling `FILTERS` for person categories, or wine gradient typographic fallback (`phbg`) for film categories.
     * Four hot-pink corner viewfinder brackets (`c-tl`, `c-tr`, `c-bl`, `c-br`).
     * Bottom-left: massive `--gold` probability (`clamp(34px, 6vw, 58px)` with `4px 4px 0 #000`), contender name, film subtitle.
     * Top-left: `★ back to leader` button shown whenever inspecting a non-leader contender.
     * Bottom-right: neon mint `.bookpill` (`{badge}{odds}` + `best in market · tap for chart`), opens the History Chart Modal.
   * **Contender Strip:** Horizontal scrollable `.scell` cards (`min-width: 180px`). Clicking swaps that contender into the Hero stage (`border-color: var(--gold)` on active card).
3. **Widest Outliers Grid (`★ 💸 widest outliers · book vs poly`):** 3-column desktop (`1fr` mobile) grid with `🥇`, `🥈`, `🥉` medals, `6px 6px 0 #000` shadows, book price vs `poly X%`, `% off poly`, and `LONG`/`SHORT` chip.
4. **Footer Link:** `▶ View full table →` routes to `/{show-slug}/table`.

### 3.5 Variant B — Terminal View (`/{show-slug}`)

1. **Marquee Ticker (`★ 🔥 movers · last 24h`):** Seamless duplicated horizontal loop combining 24h movers and current show leaders. Pauses on `:hover`.
2. **Terminal Control Bar (directly above tables):**
   * Left: `> terminal board · tap any row for chart`
   * Right: Segmented `[% | American]` toggle (scoped strictly to Terminal; Cinema stays untouched). Default: `%`.
   * **`%` mode (default):** `prob`, `kalshi`, `poly` show integer `%`; `best` and `2nd` pills show implied `%` (e.g., `[FD] 35%`).
   * **`American` mode:** `prob`, `kalshi`, `poly` convert via `pctToAm(p)`; `best` and `2nd` pills show native American odds (e.g., `[FD] +185`).
   * **`24h` column:** Always percentage-point change (`▲ +2.4%`, `▼ -1.2%`) in both modes.
   * Toggling updates only `#termTables` so the marquee animation never resets.
3. **Category Tables (Strict HTML `<table>`):**
   * Always a real `<table>` with `table-layout: fixed` and explicit `<colgroup>` widths:
     ```html
     <colgroup>
       <col style="width:32px">                     <!-- # -->
       <col>                                        <!-- contender (absorbs leftover width, ellipsis) -->
       <col class="hideM" style="width:94px">       <!-- prob bar -->
       <col class="hideM" style="width:74px">       <!-- prob -->
       <col style="width:96px">                     <!-- 24h -->
       <col class="hideM" style="width:72px">       <!-- kalshi -->
       <col class="hideM" style="width:72px">       <!-- poly -->
       <col style="width:125px">                    <!-- best -->
       <col class="hideM" style="width:125px">      <!-- 2nd -->
     </colgroup>
     ```
   * Missing market or sportsbook values render muted `—` cleanly (important when only 1–2 priority books carry a category).
   * Leader row (`index === 0`) uses filled `.tpill.best`; other rows use outlined `.tpill`.

### 3.6 History & Comparison Chart Modal

* Triggered from Cinema `.bookpill`, Terminal `<tr>`, or any `.arb` outlier card. Closes via `✕`, backdrop click, or `Escape`.
* **Axis Toggle:** `[Probability | American]` switches Y-axis between `0%–100%` and `pctToAm(t)`.
* **Ghost Nominee Chips:** Primary contender locked with `★`; sibling contenders toggle dashed `#9e7890` comparison lines.
* **Pixel Era Chart Surface (`#chart`):** Dark wine `#1b060f`, `3px solid var(--line)`, `border-radius: 0`, `4px 4px 0 #000`.
  * Polymarket (`#7dd3fc`), Kalshi (`#c4b5fd`), best book dashed reference (`#6ef3c5`), show-specific vertical catalyst markers.
  * Pointer hover crosshair + pixel tooltip showing exact date and values.
  * Lazy-loads `/data/{show-slug}/history/{category-slug}.json` on open and caches in memory.

### 3.7 Copy the Board (Exact Plain-Text Discord Format)

Preserve this exact template (scoped to the active show):

```text
🏆 THE BOARD ({SHOW_SHORT_NAME}) — {ageText}
movers: 🚀 {Name} {+X.X%} · 🚀 {Name} {+X.X%} · 🚀 {Name} {+X.X%}  |  📉 {Name} {-X.X%} · 📉 {Name} {-X.X%}

{Category Name} — {Leader Name} {pct}% poly ({+X.X%})
{Category Name} — {Leader Name} {pct}% poly ({+X.X%})

widest outliers:
{Name} {odds} @ {book} vs poly {poly}% ({off}% off)
{Name} {odds} @ {book} vs poly {poly}% ({off}% off)
{Name} {odds} @ {book} vs poly {poly}% ({off}% off)
```

Copy via `navigator.clipboard.writeText` with hidden `<textarea>` fallback; show toast `copied — go flex in discord` for 2.2s.

## 4. Odds Math & Ranking Contracts (Shared Pure Module)

Implement in `packages/shared/src/odds.ts` with 100% Vitest coverage:

```ts
export function pctToAm(p: number): string {
  if (!Number.isFinite(p) || p <= 0 || p >= 100) return "—";
  if (p >= 50) return "-" + Math.round((p / (100 - p)) * 100);
  return "+" + Math.round(((100 - p) / p) * 100);
}

export function amToPct(odds: string | number): number {
  const n = typeof odds === "number" ? odds : parseFloat(String(odds).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n) || n === 0) return 0;
  if (n > 0) return Math.round((100 / (n + 100)) * 100);
  return Math.round((Math.abs(n) / (Math.abs(n) + 100)) * 100);
}

export function amToPctExact(odds: string | number): number {
  const n = typeof odds === "number" ? odds : parseFloat(String(odds).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n) || n === 0) return 0;
  if (n > 0) return (100 / (n + 100)) * 100;
  return (Math.abs(n) / (Math.abs(n) + 100)) * 100;
}

export function amToDecimal(odds: number): number {
  return odds > 0 ? 1 + odds / 100 : 1 + 100 / Math.abs(odds);
}
```

### Canonical Rules

1. **Headline `pct`:** Polymarket probability (stored to 2 decimals), falling back to Kalshi if Polymarket lacks that contender. Sub-1% probabilities `(0, 1)` display as `<1%` in headline/summary pills and `0.x%` (`<0.1%` below `0.1%`) in detail tables.
2. **24h Move (`chg`):** `current_poly_pct - poly_pct_24h_ago` (nearest snapshot in `[18h, 36h]` window), falling back to Kalshi's `[18h, 36h]` lookback when Polymarket is `null` (e.g., Kalshi-only Critics Choice Screenplays).
3. **Best & 2nd Best Book:** Filter active quotes within freshness window (`<= 48h`), sort descending by `amToDecimal(odds_american)`. Top unique book = `best`, second unique book = `second` (or `null` when only one book posts the category). When `sportsbook_quotes` has zero active rows (`hasAnyBooks === false`), the UI enters Pre-Sportsbook Mode: hides empty `best`/`2nd`/book columns, hides the Outliers & Discord outliers sections cleanly (Hub shows `awaiting sportsbooks`), and unhides `prob` on mobile Terminal.
4. **Outliers (`book vs poly`):**
   * `diff = poly_pct - amToPctExact(odds_american)`
   * `off = Math.abs(diff)` (rounded to 1 decimal)
   * `dir = diff > 0 ? "LONG" : "SHORT"`
   * Ignore dead lines (`poly_pct < 3`). Rank descending by `off`.

## 5. Production Tech Stack & GitHub Pages Workflow ($0/mo)

| Layer | Production Choice | Scope |
| :--- | :--- | :--- |
| **Repo & Branches** | **`AwardsOdds`** (`2027` dev branch, `main` live branch) | Build everything cleanly on `2027`; keep `main` untouched until launch cutover. |
| **Frontend** | **Vite + Vanilla TypeScript** (strict mode) | **Built in `apps/web`** — zero framework boilerplate, exact 1:1 port of v4.2 Pixel Era CSS/DOM, sub-30 KB gzipped bundle. |
| **Shared Logic** | **TypeScript + Zod + Vitest** (`packages/shared`) | **Built in `packages/shared`** — single source of truth for odds math, sub-1% formatters, Discord export, and JSON contracts. |
| **Database** | **Native PostgreSQL 15 on Raspberry Pi 3B+** (`127.0.0.1:5432`) | **Provisioned via `deploy/pi/setup-pi.sh` & `001_init.sql`** (`compose.yml` kept for local/CI dev) — stores shows, categories, contenders, `market_snapshots`, and `sportsbook_quotes`. |
| **Market Collectors** | **Python Polymarket + Kalshi Collector (`collectors/`)** | **30-min `systemd` timer** (`awardsodds-poll.timer` -> `deploy/pi/run-poll-and-sync.sh`) polling Gamma + Trade API v2 into local Postgres. |
| **Snapshot Publisher** | **Node.js / TypeScript CLI (`publish.ts` & `pi-sync.ts`)** | **Built in `publisher/`** — reads local Pi Postgres (`NODE_OPTIONS=--max-old-space-size=384`), validates via Zod, delta-gates & pushes static JSON into `apps/web/public/data/`. |
| **Static Hosting** | **GitHub Pages (GitHub Actions workflow)** | **`.github/workflows/deploy.yml`** — builds `apps/web/dist` with `CNAME` (`awardsodds.com`) and static route entry HTML files; zero DNS changes on cutover. |

### GitHub Actions Deployment & Pi Data Refresh Flow

1. **Pi Collector & Delta-Gated Sync (`deploy/pi/run-poll-and-sync.sh`):**
   * `awardsodds-poll.timer` runs every 30 minutes on the Raspberry Pi 3B+: Step 1 runs `collectors/poll.py` (exiting cleanly before Node starts to respect 1 GB RAM), then Step 2 runs `pnpm pi:sync` (capped at `--max-old-space-size=384`).
   * While staging on `2027`, the timer can run DB-only (`--no-sync`) or push snapshots to `2027` (`--push`). Once live on `main`, `pnpm pi:sync -- --push --allow-main` commits updated `apps/web/public/data/` snapshots when probabilities move `>= 1.0%`, sportsbook quotes change, roster changes, or the 6h heartbeat expires.
2. **`.github/workflows/deploy.yml`:**
   * Triggers on push to `main` (production cutover) and `workflow_dispatch`.
   * Steps: `pnpm install` (without `cache: "pnpm"`, since `pnpm-lock.yaml` is gitignored) → `pnpm test` & `pnpm typecheck` → optional `pnpm publish:data` if `DATABASE_URL` secret is ever configured → `pnpm --filter web build` → verify `CNAME`, `.nojekyll`, and route HTMLs → deploy `apps/web/dist` to GitHub Pages.
3. **Safe Cutover Plan (`2027` → `main`):**
   * Develop and test (`pnpm dev` / `pnpm preview` / `pnpm pi:sync`) strictly on `2027`.
   * When ready to go live on `awardsodds.com`, switch GitHub Pages source in repo settings to **GitHub Actions**, back up old `main` to a `legacy-2026` branch/tag, merge or fast-forward `2027` into `main`, and let `deploy.yml` publish immediately with `CNAME` intact.

## 6. Data Ingestion Architecture

* **Prediction Markets (`collectors/`):**
  * **Polymarket** (public Gamma API) and **Kalshi** (public Trade API v2) are polled via `collectors/poll.py` driven by `collectors/markets.json`.
  * Supports both open-field shows (`oscars`, `auto_add_min_prob_pct: 2.0`) and locked nominee slates (`critics-choice`, including Kalshi-only Screenplay categories).
* **Sportsbooks (Future Daily Ontario Bots):**
  * Low-frequency daily bots running on the same **Raspberry Pi (Ontario residential IP + Tailscale)**.
  * **Priority books:** **Ontario FanDuel** and **Ontario DraftKings** first, targeting **only the specific awards betting sections** (Critics Choice / Academy Awards pages). Additional books (`BetMGM`, `theScore`, `BetOnline`, etc.) remain ready in the `BOOKS` registry for later expansion.
  * Bots resolve contender names via `external_mappings`, quarantine unknown labels into `unmapped_outcomes` (manageable via `pnpm map:list`, `pnpm map:link`, `pnpm map:promote`, `pnpm map:ignore`), and insert validated American odds into `sportsbook_quotes`.
* **Manual / Dev Override Workflow:**
  * `publisher/overrides/{show-slug}.json` + `pnpm db:import-override` (or `pnpm publish:data -- --from-overrides`) allows instant offline/override snapshot compilation anytime.

## 7. PostgreSQL Schema (`supabase/migrations/001_init.sql`)

```sql
-- 1. Award Shows (Powers `/` Splash Page & `/{show-slug}` Routing)
CREATE TABLE award_shows (
  id                SERIAL PRIMARY KEY,
  slug              TEXT UNIQUE NOT NULL,        -- 'critics-choice', 'oscars'
  name              TEXT NOT NULL,               -- '32nd Critics Choice Awards', '99th Oscars'
  short_name        TEXT NOT NULL,               -- 'Critics Choice', 'Oscars'
  subtitle          TEXT DEFAULT '',             -- 'film categories only'
  ceremony_date     DATE NOT NULL,               -- e.g. '2027-01-10', '2027-03-14'
  status            TEXT NOT NULL DEFAULT 'upcoming'
                    CHECK (status IN ('live', 'upcoming', 'archived')),
  sort_order        INT NOT NULL DEFAULT 100,
  stale_after_hours INT NOT NULL DEFAULT 30,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Categories (Film Categories Only, Scoped to an Award Show)
CREATE TABLE categories (
  id            SERIAL PRIMARY KEY,
  show_id       INT NOT NULL REFERENCES award_shows(id) ON DELETE CASCADE,
  slug          TEXT NOT NULL,                   -- 'best-picture', 'best-actor', etc.
  name          TEXT NOT NULL,                   -- 'Best Picture'
  short_name    TEXT NOT NULL,                   -- 'Best Picture', 'Best Supp. Actor'
  subtitle      TEXT DEFAULT '',                 -- 'the big one'
  sort_order    INT NOT NULL DEFAULT 100,
  is_person_cat BOOLEAN NOT NULL DEFAULT FALSE,  -- true => inline SVG pixel portrait; false => title box
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (show_id, slug)
);

-- 3. Canonical Contenders (Scoped to a Category)
CREATE TABLE contenders (
  id            SERIAL PRIMARY KEY,
  category_id   INT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  slug          TEXT NOT NULL,                   -- 'timothee-chalamet'
  name          TEXT NOT NULL,                   -- 'Timothée Chalamet'
  film_sub      TEXT DEFAULT '',                 -- 'Marty Supreme'
  has_pic       BOOLEAN NOT NULL DEFAULT FALSE,  -- drives inline SVG pixel portrait placeholder
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (category_id, slug)
);

-- 4. External Source -> Canonical Contender Mapping (Used by Future Bots & APIs)
CREATE TABLE external_mappings (
  id            SERIAL PRIMARY KEY,
  show_id       INT NOT NULL REFERENCES award_shows(id) ON DELETE CASCADE,
  source        TEXT NOT NULL,                   -- 'polymarket' | 'kalshi' | 'bot_fanduel_on' | 'bot_draftkings_on'
  external_id   TEXT NOT NULL,                   -- token_id, ticker, or normalized 'cat::name'
  external_name TEXT NOT NULL,
  contender_id  INT NOT NULL REFERENCES contenders(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (show_id, source, external_id)
);

-- 5. Unmapped Upstream Outcomes (Quarantine Queue for Future Bots)
CREATE TABLE unmapped_outcomes (
  id            SERIAL PRIMARY KEY,
  show_id       INT NOT NULL REFERENCES award_shows(id) ON DELETE CASCADE,
  source        TEXT NOT NULL,
  external_id   TEXT NOT NULL,
  external_name TEXT NOT NULL,
  category_hint TEXT,
  raw_odds      TEXT,
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved      BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (show_id, source, external_id)
);

-- 6. Prediction Market Snapshots (Time-Series from Polymarket & Kalshi Public APIs)
CREATE TABLE market_snapshots (
  id            BIGSERIAL PRIMARY KEY,
  contender_id  INT NOT NULL REFERENCES contenders(id) ON DELETE CASCADE,
  source        TEXT NOT NULL CHECK (source IN ('polymarket', 'kalshi')),
  prob_pct      NUMERIC(5,2) NOT NULL CHECK (prob_pct >= 0 AND prob_pct <= 100),
  bid_pct       NUMERIC(5,2),
  ask_pct       NUMERIC(5,2),
  volume_usd    NUMERIC(14,2),
  captured_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_market_snap_lookup
  ON market_snapshots (contender_id, source, captured_at DESC);

-- 7. Sportsbook Quotes (Time-Series from Daily Ontario FanDuel / DraftKings Bots & Overrides)
CREATE TABLE sportsbook_quotes (
  id              BIGSERIAL PRIMARY KEY,
  contender_id    INT NOT NULL REFERENCES contenders(id) ON DELETE CASCADE,
  book            TEXT NOT NULL,                 -- canonical BOOKS key ('FanDuel', 'DraftKings', etc.)
  odds_american   INT NOT NULL CHECK (odds_american <= -100 OR odds_american >= 100),
  implied_pct     NUMERIC(5,2) NOT NULL,
  extraction_mode TEXT NOT NULL DEFAULT 'bot'
                  CHECK (extraction_mode IN ('bot', 'xhr', 'manual')),
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  captured_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_book_quotes_lookup
  ON sportsbook_quotes (contender_id, book, captured_at DESC);

-- 8. Show-Specific Catalyst Dates (Vertical Chart Markers)
CREATE TABLE catalysts (
  id            SERIAL PRIMARY KEY,
  show_id       INT NOT NULL REFERENCES award_shows(id) ON DELETE CASCADE,
  event_date    DATE NOT NULL,
  label         TEXT NOT NULL,                   -- 'Noms · Dec 12', 'BAFTA · Feb 22'
  short_label   TEXT NOT NULL,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE
);

-- 9. Ingestion Audit Log (Health & Stale Tracking)
CREATE TABLE ingest_runs (
  id            BIGSERIAL PRIMARY KEY,
  show_id       INT REFERENCES award_shows(id) ON DELETE SET NULL,
  source        TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('ok', 'partial', 'error')),
  rows_written  INT NOT NULL DEFAULT 0,
  unmapped_cnt  INT NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at   TIMESTAMPTZ
);
```

## 8. Static JSON Data Contracts (Frontend ↔ Publisher)

### 8.1 `/data/shows.json` (Powers `/` Launch Hub & Show Switcher)

```ts
export interface ShowsIndex {
  version: string;          // "5.2"
  generatedAt: string;      // ISO 8601 UTC
  shows: Array<{
    slug: string;           // "critics-choice", "oscars"
    name: string;           // "32nd Critics Choice Awards"
    shortName: string;      // "Critics Choice"
    subtitle: string;
    ceremonyDate: string;   // "2027-01-10"
    status: "live" | "upcoming" | "archived";
    categoryCount: number;
    generatedAt: string | null;
    headline?: {
      category: string;
      leader: string;
      pct: number;
    } | null;
    topOutlier?: {
      name: string;
      book: string;
      odds: string;
      off: number;
    } | null;
  }>;
}
```

### 8.2 `/data/{show-slug}/board.json` (Powers `/{show-slug}`)

```ts
export interface BoardSnapshot {
  version: string;          // "5.2"
  showSlug: string;         // "critics-choice"
  showName: string;         // "32nd Critics Choice Awards"
  showShortName: string;    // "Critics Choice"
  ceremonyDate: string;     // "2027-01-10"
  generatedAt: string;      // ISO 8601 UTC
  staleAfterHours: number;  // default 30
  movers: Array<{
    contenderId: number;
    name: string;
    cat: string;
    catSlug: string;
    chg: number;
  }>;
  categories: Array<{
    slug: string;
    name: string;
    shortName: string;
    sub: string;
    contenders: Array<{
      id: number;
      slug: string;
      name: string;
      sub: string;
      pic: boolean;         // true renders inline SVG pixel portrait
      pct: number;
      chg: number;
      kalshi: number | null;
      poly: number | null;
      best: BookOffer | null;
      second: BookOffer | null;
      allBooks?: BookOffer[];
    }>;
  }>;
  outliers: Array<{
    contenderId: number;
    name: string;
    cat: string;
    catSlug: string;
    book: string;
    odds: string;
    poly: number;
    off: number;
    dir: "LONG" | "SHORT";
    pic: boolean;
  }>;
}

export interface BookOffer {
  book: string;
  odds: string;
  oddsNum: number;
  imp: number;
  capturedAt: string;
}
```

### 8.3 `/data/{show-slug}/history/{category-slug}.json`

Hybrid timeline format:
* Snapshots older than 48h: 1 UTC daily point (`["YYYY-MM-DD", pct]`, keeping latest of that UTC day).
* Snapshots within the last 48h: full UTC ISO timestamps (`["YYYY-MM-DDTHH:MM:SSZ", pct]`) preserving 30-min intraday resolution.
* The chart modal provides a `[48h | All]` timeframe toggle (auto-defaulting to `48h` when `< 4` distinct days of live history exist).

```ts
export interface CategoryHistory {
  showSlug: string;
  categorySlug: string;
  generatedAt: string;
  catalysts: Array<{ date: string; label: string }>;
  series: Record<string, {
    contenderId: number;
    name: string;
    polymarket: Array<[string, number]>;
    kalshi: Array<[string, number]>;
  }>;
}
```

## 9. Repository Layout (`AwardsOdds` Repo · `2027` Branch)

```text
AwardsOdds/                          # Develop on `2027` branch (`main` holds live site)
├── .github/
│   └── workflows/
│       └── deploy.yml               # Test -> typecheck -> optional DB publish -> Vite build -> GitHub Pages
├── apps/
│   └── web/                         # Vite + strict TypeScript (Zero framework)
│       ├── index.html
│       ├── vite.config.ts           # base: "/" + plugin emitting show route HTMLs & 404.html
│       ├── public/
│       │   ├── CNAME                # awardsodds.com
│       │   ├── .nojekyll            # Disable Jekyll processing on GitHub Pages
│       │   └── data/                # Compiled snapshots (shows.json, critics-choice/, oscars/)
│       └── src/
│           ├── styles/pixel.css     # Locked Pixel Era v4.2 CSS + Launch Hub styles
│           ├── router.ts            # Clean History API router (/, /:show, /:show/table)
│           ├── lib/books.ts         # Canonical BOOKS registry + badge() + hasAnyBooks()
│           ├── lib/portrait.ts      # Basic inline SVG pixel-art portrait + FILTERS cycling
│           ├── lib/seo.ts           # Route-specific OpenGraph metadata injector
│           ├── lib/time.ts          # Timezone-safe countdowns + smart relative age formatter
│           ├── lib/clipboard.ts     # Exact Discord plain-text formatter + fallback copy
│           ├── views/hub.ts         # `/` Award Show Splash Page with live countdown cards
│           ├── views/board.ts       # `/{show-slug}` Topbar + Cinema/Terminal switcher
│           ├── views/cinema.ts      # Variant A
│           ├── views/terminal.ts    # Variant B (fixed table + [% | American] toggle)
│           ├── views/fulltable.ts   # Full sportsbook / market matrix view
│           ├── modal/chart.ts       # Pixel-era interactive SVG chart + [48h | All] + ghost nominees
│           └── main.ts
├── collectors/                      # Python Polymarket Gamma & Kalshi Trade API v2 pollers
│   ├── markets.json                 # Show/category market tickers & open-field auto-add thresholds
│   ├── poll.py                      # Writes validated market_snapshots + unmapped_outcomes
│   └── tests/                       # Pytest unit tests
├── deploy/
│   └── pi/                          # Raspberry Pi 3B+ PostgreSQL 15, systemd timer, backup/restore
├── docs/
│   └── pi-database-setup.md         # Pi 3B+ Postgres & Tailscale runbook
├── packages/
│   └── shared/                      # Odds math + sub-1% formatters + Zod schemas + Vitest tests
│       └── src/
│           ├── odds.ts
│           ├── schemas.ts
│           └── discord.ts
├── publisher/                       # Postgres -> Static JSON compiler & admin CLIs
│   ├── overrides/                   # Manual JSON drop-ins (critics-choice.json, oscars.json)
│   └── src/
│       ├── db.ts                    # Postgres client (postgres.js)
│       ├── seed.ts                  # Seeds Critics Choice & Oscars (top 6–8 film categories)
│       ├── clear-mock.ts            # Resets mock/override snapshots cleanly before live polling
│       ├── import-override.ts       # Validates & writes manual JSON snapshots into Postgres
│       ├── map-cli.ts               # CLI for managing external_mappings & unmapped_outcomes
│       ├── publish.ts               # Compiles shows.json, board.json, history/*.json -> public/data/
│       └── pi-sync.ts               # Delta-gated sync & optional git push (`pnpm pi:sync`)
└── supabase/
    └── migrations/
        └── 001_init.sql
```

## 10. Milestone Progress & Acceptance Checklist

### Milestone 1 — Pi Postgres, Live Market Collectors & Publisher (Complete)
* [x] Branch `2027` active (`main` untouched).
* [x] `pnpm` monorepo initialized (`packages/shared`, `apps/web`, `publisher`).
* [x] Native PostgreSQL 15 provisioned on Raspberry Pi 3B+ (`127.0.0.1:5432`) via `deploy/pi/setup-pi.sh`.
* [x] `collectors/poll.py` + `awardsodds-poll.timer` (30m) writing live Polymarket & Kalshi `market_snapshots` for `oscars` (8/8) and `critics-choice` (6/8 Poly, 8/8 Kalshi).
* [x] `publish.ts` & `pi-sync.ts` compiling Zod-validated snapshots into `apps/web/public/data/`.

### Milestone 2 — Pixel Era v4.2 Polish, Pre-Sportsbook Mode & CI Readiness
* [x] Launch Hub (`/`), Cinema, Terminal (`[% | American]`), Chart Modal (`[48h | All]`, `[Probability | American]`), and Matrix (`/{show-slug}/table`).
* [x] Pre-Sportsbook Mode (`hasAnyBooks === false`): hide empty book/outlier columns & sections cleanly, keep mobile Terminal `prob` visible, show `awaiting sportsbooks` on Hub, auto-reappear once `sportsbook_quotes` has rows.
* [x] Real-data edge cases: Kalshi-only 24h `chg` fallback + chart/copy labels, sub-1% formatting (`<1%` summary / `0.x%` tables), hybrid 48h intraday + daily chart history.
* [x] Fix strict-null TS error in `chart.ts` and `.github/workflows/deploy.yml` (no `cache: "pnpm"`).
* [x] Verify `pnpm typecheck`, `pnpm test`, and `pnpm --filter web build` (including `CNAME`, `.nojekyll`, and clean-URL route HTMLs).
* [ ] On Pi: run `pnpm pi:sync` dry-run -> preview with live Postgres data -> switch `awardsodds-poll.service` from `--no-sync` to `--push` when ready -> cutover `2027` -> `main`.