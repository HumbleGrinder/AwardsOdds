# awardsodds.com — Odds Scraping Handoff (Polymarket + Kalshi)

**Purpose:** Reproduce/rebuild the automated odds-scraping pipeline in a fresh chat, for the revamp targeting the next Oscars cycle.

**How to use this doc:** This reconstructs the working approach from project history — the exact mechanics that were learned the hard way (API quirks, Firebase write strategy, GitHub Actions setup). I was not able to pull the live files from `humblegrinder/Odds` directly in this session (unauthenticated GitHub API call hit a rate limit), so before wiring anything back up, diff the code below against whatever is currently committed in the repo — especially the exact Firebase key names for nominees/categories, since those are project-specific and could have drifted. The Polymarket Gamma API and Kalshi v2 API mechanics below were freshly checked against current docs as of Aug 2026.

---

## 0. System overview

Two independent scraping paths write into the same Firebase Realtime Database, into per-event nodes (`oscars/`, `baftas/`, etc.):

| Source | Coverage | Trigger | Auth |
|---|---|---|---|
| **Polymarket** | All major categories, every event | GitHub Actions cron, daily | None (public Gamma API) |
| **Kalshi** | Only categories that have an actual Kalshi market (was 6/~15 for BAFTAs) | Manual/admin-triggered or cron (decide when rebuilding) | None for market data (public v2 endpoints) |

Both scripts follow the same pattern: **fetch → parse → convert to American odds → targeted Firebase `update()` that touches only that sportsbook's leaf key**, never a full node overwrite. That last point caused a real bug (see below) and is the most important thing to preserve when rebuilding.

---

## 1. Polymarket

### 1.1 What worked

- **Gamma API, `/events` endpoint, queried by slug** — not `/markets`. An Oscar category (e.g. Best Picture) maps to one Polymarket *event*, which contains one *market* per nominee.
  ```
  GET https://gamma-api.polymarket.com/events?slug=oscars-2026-best-picture-winner
  ```
  Returns a JSON **array** (not a single object) — take `data[0]`.
- **`outcomePrices` and `outcomes` are JSON-encoded strings, not arrays.** Every market object looks like:
  ```json
  { "outcomes": "[\"Yes\", \"No\"]", "outcomePrices": "[\"0.42\", \"0.58\"]" }
  ```
  You must `JSON.parse()` both before indexing into them. This is the single most common Polymarket integration bug and it was hit here too.
- **Writing only the `polymarket` leaf per nominee**, using Firebase's multi-path `update()`:
  ```js
  db.ref(`oscars/${categoryKey}/odds`).update({
    'timothee-chalamet/polymarket': -150,
    'zendaya/polymarket': '+250',
    // ...
  });
  ```
  This lets the daily automated run touch *only* Polymarket data while leaving FanDuel, DraftKings, and every other manually/admin-entered sportsbook value untouched.
- **GitHub Actions cron**, storing the Firebase service account JSON as the `FIREBASE_CONFIG` repo secret, pinned to **Node 20** (required — `firebase-admin`'s dependency tree doesn't resolve cleanly on older Node versions in Actions runners).
- Node 20 has **native global `fetch`** — no need for a `node-fetch` dependency.

### 1.2 What didn't work / pitfalls hit

- **Guessing slugs from the category name failed silently.** Polymarket's actual slug wording doesn't always match the "official" award category name (word order, abbreviations, year placement). A wrong slug doesn't 404 — it returns an empty array, which is easy to miss if you don't explicitly check `data.length === 0` and log it. The reliable fix: open the actual Polymarket event page in a browser and copy the slug straight out of the URL.
- **Forgetting to `JSON.parse()`** `outcomePrices`/`outcomes` produced garbage (`NaN` odds, or `TypeError: outcomePrices.findIndex is not a function`) because they're strings until parsed.
- **Overwriting the whole category node instead of just the `polymarket` key.** An early version of the script did `db.ref('oscars/bestPicture/odds').set(polymarketOnlyData)` — this replaced the *entire* odds object for that category, wiping every other sportsbook's admin-entered odds each morning at 11:59 AM. Root-caused after odds "kept disappearing" — the fix was switching to scoped multi-path `update()` calls as shown above, never `.set()` on a shared parent node.
- **Running a stale local copy of the script.** At one point the script was debugged and "fixed" locally, but GitHub Actions kept behaving like the old version — because the committed version on GitHub hadn't actually been updated/pushed. Lesson: when a script behaves differently in Actions than locally, diff against the raw GitHub file (`raw.githubusercontent.com/.../script.js`) before assuming the bug is in the logic.
- **DST drift on the cron schedule.** GitHub Actions cron is UTC-only. `59 16 * * *` was chosen to land at 11:59 AM **EST**. Once Daylight Saving kicks in (mid-March, which is right around Oscars season), that same UTC time lands at 12:59 PM EDT instead. Not a bug exactly, but worth deciding explicitly whether the schedule should be DST-aware (e.g. two cron entries, one commented out and swapped seasonally) or just accepted as "roughly noon."

### 1.3 Final working solution

**`scripts/update-polymarket-odds.js`**
```js
const admin = require('firebase-admin');

const serviceAccount = JSON.parse(process.env.FIREBASE_CONFIG);
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: 'https://odds-32154-default-rtdb.firebaseio.com',
});
const db = admin.database();

// Map our Firebase category key -> the exact Polymarket event slug.
// Re-derive these from the live Polymarket event URLs each award season —
// slugs are not predictable from the category name alone.
const EVENT_SLUGS = {
  bestPicture: 'oscars-2027-best-picture-winner',
  bestDirector: 'oscars-2027-best-director-winner',
  bestActor: 'oscars-2027-best-actor-winner',
  bestActress: 'oscars-2027-best-actress-winner',
  bestSupportingActor: 'oscars-2027-best-supporting-actor-winner',
  bestSupportingActress: 'oscars-2027-best-supporting-actress-winner',
  // add remaining categories once nominees + Polymarket events exist
};

function probabilityToAmericanOdds(prob) {
  if (!(prob > 0) || !(prob < 1)) return null;
  return prob >= 0.5
    ? Math.round((prob / (1 - prob)) * -100)          // negative number
    : `+${Math.round(((1 - prob) / prob) * 100)}`;    // string, "+xxx"
}

function slugifyNomineeName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

async function fetchPolymarketEvent(slug) {
  const res = await fetch(`https://gamma-api.polymarket.com/events?slug=${slug}`);
  if (!res.ok) throw new Error(`Polymarket ${res.status} for slug "${slug}"`);
  const data = await res.json();
  return data[0]; // /events returns an array even for a single slug
}

async function updateCategory(categoryKey, slug) {
  const event = await fetchPolymarketEvent(slug);
  if (!event || !event.markets || event.markets.length === 0) {
    console.warn(`[skip] no event/markets for slug "${slug}" — check it still exists`);
    return;
  }

  const updates = {};
  for (const market of event.markets) {
    const nominee = market.groupItemTitle || market.question;
    const outcomes = JSON.parse(market.outcomes);        // e.g. ["Yes","No"]
    const prices = JSON.parse(market.outcomePrices);     // e.g. ["0.42","0.58"]
    const yesIdx = outcomes.findIndex(o => o.toLowerCase() === 'yes');
    if (yesIdx === -1) continue;

    const odds = probabilityToAmericanOdds(parseFloat(prices[yesIdx]));
    if (odds === null) continue;

    const nomineeKey = slugifyNomineeName(nominee);
    updates[`${nomineeKey}/polymarket`] = odds; // scoped write — do NOT touch sibling keys
  }

  if (Object.keys(updates).length === 0) return;
  await db.ref(`oscars/${categoryKey}/odds`).update(updates);
  console.log(`[ok] ${categoryKey}: updated ${Object.keys(updates).length} nominees`);
}

(async () => {
  for (const [categoryKey, slug] of Object.entries(EVENT_SLUGS)) {
    try {
      await updateCategory(categoryKey, slug);
    } catch (err) {
      console.error(`[fail] ${categoryKey}:`, err.message);
    }
    await new Promise(r => setTimeout(r, 400)); // light rate-limiting courtesy delay
  }
  process.exit(0);
})();
```

**`.github/workflows/update-polymarket.yml`**
```yaml
name: Update Polymarket Odds

on:
  schedule:
    - cron: '59 16 * * *'   # ~11:59 AM EST — drifts 1hr during EDT, see notes above
  workflow_dispatch:          # allows manual "Run workflow" trigger from GitHub UI

jobs:
  update-odds:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'   # required for firebase-admin compatibility
      - run: npm install firebase-admin
      - name: Fetch and update Polymarket odds
        env:
          FIREBASE_CONFIG: ${{ secrets.FIREBASE_CONFIG }}
        run: node scripts/update-polymarket-odds.js
```

---

## 2. Kalshi

### 2.1 What worked

- **Public v2 market-data endpoints, no authentication needed** for reads (auth/RSA-signing is only required for placing trades, which this project never does):
  ```
  GET https://api.elections.kalshi.com/trade-api/v2/markets?series_ticker=KXBAFTAFILM&status=open
  ```
- **Series-ticker based lookup** rather than trying to search by category name — Kalshi tickers follow a `KX<SHOW><CATEGORY>` style pattern (e.g. `KXBAFTAFILM`, `KXBAFTADIR`), found by searching Kalshi's site/app for the specific market and reading the ticker off it.
- **Mapping only the categories that actually exist on Kalshi**, rather than assuming 1:1 parity with the sportsbook/Polymarket category list. For BAFTAs this ended up being 6 categories: Best Picture, Director, Actor, Actress, Supporting Actor, Supporting Actress.
- **Deriving American odds from `yes_bid`/`yes_ask` midpoint** (both in cents, 1–99) rather than `last_price`, since `last_price` can be stale on a thin/low-volume market.

### 2.2 What didn't work / pitfalls hit

- **Assuming every category would have a Kalshi market.** Most award categories (Editing, Sound, VFX, Score, etc.) simply don't exist on Kalshi. A request for a nonexistent series doesn't error — it returns `{"markets": []}`, which fails *silently* unless you explicitly check for an empty array and log/skip it.
- **Base URL uncertainty.** Kalshi's own documentation has referenced the public data host as both `api.elections.kalshi.com` and, more recently, `external-api.kalshi.com` (the "elections" name is legacy — despite the name it serves all Kalshi markets, not just elections). **Confirm the current canonical host against docs.kalshi.com before rebuilding** — this is the one piece of the Kalshi integration most likely to have changed since it was last touched.
- **Ticker names aren't derivable programmatically.** The `KXBAFTA<CATEGORY>` pattern isn't fully predictable (e.g. `FILM` vs `PICTURE` vs `BESTPICTURE`) — each ticker had to be looked up individually rather than generated from the category name in code.

### 2.3 Final working solution

**`scripts/update-kalshi-odds.js`**
```js
const admin = require('firebase-admin');
// ... same firebase-admin init as the Polymarket script ...
const db = admin.database();

// CONFIRM against docs.kalshi.com before reusing — Kalshi has used more than
// one hostname for the same public market data.
const KALSHI_BASE = 'https://api.elections.kalshi.com/trade-api/v2';

// Only categories confirmed to exist as real Kalshi markets — look each one
// up manually via the Kalshi site/app, do not assume full category coverage.
const SERIES_TICKERS = {
  bestPicture: 'KXBAFTAFILM',
  bestDirector: 'KXBAFTADIR',
  bestActor: 'KXBAFTAACTOR',
  bestActress: 'KXBAFTAACTRESS',
  bestSupportingActor: 'KXBAFTASUPACTOR',
  bestSupportingActress: 'KXBAFTASUPACTRESS',
};

function centsToAmericanOdds(cents) {
  const prob = cents / 100;
  if (!(prob > 0) || !(prob < 1)) return null;
  return prob >= 0.5
    ? Math.round((prob / (1 - prob)) * -100)
    : `+${Math.round(((1 - prob) / prob) * 100)}`;
}

function slugifyNomineeName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

async function fetchSeriesMarkets(seriesTicker) {
  const res = await fetch(`${KALSHI_BASE}/markets?series_ticker=${seriesTicker}&status=open`);
  if (!res.ok) throw new Error(`Kalshi ${res.status} for series "${seriesTicker}"`);
  const data = await res.json();
  return data.markets || [];
}

async function updateCategory(categoryKey, seriesTicker) {
  const markets = await fetchSeriesMarkets(seriesTicker);
  if (markets.length === 0) {
    console.warn(`[skip] no open Kalshi markets for "${seriesTicker}" this season`);
    return;
  }

  const updates = {};
  for (const market of markets) {
    // Verify the actual field holding the nominee name against a live API
    // response before relying on it — Kalshi's per-market title fields
    // (yes_sub_title / title) can vary by series.
    const nomineeRaw = market.yes_sub_title || market.title;
    const nomineeKey = slugifyNomineeName(nomineeRaw);
    const midCents = (market.yes_bid + market.yes_ask) / 2;
    const odds = centsToAmericanOdds(midCents);
    if (odds !== null) updates[`${nomineeKey}/kalshi`] = odds;
  }

  if (Object.keys(updates).length === 0) return;
  await db.ref(`baftas/${categoryKey}/odds`).update(updates); // scoped write, same pattern as Polymarket
  console.log(`[ok] ${categoryKey}: updated ${Object.keys(updates).length} nominees from Kalshi`);
}

(async () => {
  for (const [categoryKey, ticker] of Object.entries(SERIES_TICKERS)) {
    try {
      await updateCategory(categoryKey, ticker);
    } catch (err) {
      console.error(`[fail] ${categoryKey}:`, err.message);
    }
  }
  process.exit(0);
})();
```

Whether to put this on its own GitHub Actions cron (mirroring the Polymarket workflow) or trigger it manually from `admin.html` is an open decision — the original didn't necessarily automate this on the same schedule since coverage is partial. For the revamp, decide based on how many Oscars categories actually get Kalshi markets this year; if it's still a handful, a manual "Refresh Kalshi Odds" admin button may be less noisy than a daily cron that mostly no-ops.

---

## 3. Firebase — shared plumbing both scripts depend on

- **Realtime Database**, `odds-32154-default-rtdb.firebaseio.com`, v9 **compat** SDK on the frontend.
- **Security rules** (required for the bulk-upload/admin write path to work at all):
  ```json
  {
    "rules": {
      ".read": true,
      ".write": "auth != null"
    }
  }
  ```
- **Anonymous auth** must be enabled in the Firebase console (Authentication → Sign-in method → Anonymous), and the client signs in anonymously before any write:
  ```js
  firebase.initializeApp(firebaseConfig);
  firebase.auth().signInAnonymously();
  ```
- **GitHub Actions writes use `firebase-admin`** with a service-account key (full JSON) stored as the `FIREBASE_CONFIG` repo secret — this bypasses the anonymous-auth rule entirely since the admin SDK has full access by default, so the `auth != null` rule only really gates the browser-based admin panel/bulk-upload tool, not the Actions scripts.
- **Path convention:** `<event>/<categoryKey>/odds/<nomineeKey>/<sportsbookKey>`, e.g. `oscars/bestPicture/odds/timothee-chalamet/polymarket`. Both scraping scripts assume nominee keys already exist (created via the admin panel/bulk upload first) — a scraper run for a nominee key that doesn't already exist will just create a new sparse node rather than erroring, which can silently produce a duplicate/mismatched entry if the slugified name doesn't exactly match what's already in Firebase. Worth a manual diff check after the first run each season.

---

## 4. Odds comparison logic (`findBestOdds`)

The gotcha here wasn't the math — it's that American odds are sometimes stored as strings (`"+350"`, `"-110"`, or bare `"350"` needing a `+` prepended) rather than numbers, and naive string comparison breaks. Once parsed to actual signed integers, a straight numeric max works correctly, because valid American odds never fall between -99 and +99 — the scale is continuous in "goodness for the bettor" once you're on integers:

```js
function parseAmericanOdds(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  let str = String(raw).trim();
  if (!str.startsWith('+') && !str.startsWith('-')) str = '+' + str; // bare positive
  const num = parseInt(str, 10);
  return Number.isNaN(num) ? null : num;
}

function findBestOdds(oddsBySportsbook) {
  let best = null, bestBook = null;
  for (const [book, raw] of Object.entries(oddsBySportsbook)) {
    const val = parseAmericanOdds(raw);
    if (val === null) continue;
    if (best === null || val > best) { best = val; bestBook = book; }
  }
  return { book: bestBook, odds: best };
}
```

---

## 5. Reproduction checklist for the revamp

1. Archive the completed Oscars 2026 hero section into "Completed Events," matching how BAFTAs/Grammys/Golden Globes were demoted.
2. Stand up the new active event page for the upcoming Oscars ceremony, reusing the dark/gold-shimmer/Playfair Display styling from the BAFTA/Oscars 2026 pages.
3. In `admin.html` and `bulk-upload.html`, extend `sportsbooksByEvent` for the new event if the sportsbook lineup changes at all.
4. Once nominees are announced (typically mid-January), populate nominee keys in Firebase for each category via the admin panel/bulk upload first — the scrapers update existing nominee nodes, they don't create the category structure from scratch.
5. Once nominees exist on Polymarket, find each category's actual event slug from the live Polymarket event URL and fill in `EVENT_SLUGS`. Do not guess slugs from category names.
6. Check Kalshi for which categories (if any) have real markets this cycle; fill in `SERIES_TICKERS` only for those, leave the rest out.
7. Confirm the Kalshi base host (`api.elections.kalshi.com` vs `external-api.kalshi.com`) against current docs.kalshi.com before deploying.
8. Update the GitHub Actions workflow's event/category references, confirm the `FIREBASE_CONFIG` secret and Node 20 pin are still in place, and do one `workflow_dispatch` manual run before trusting the cron.
9. Spot-check the first automated write against the Firebase console — confirm it touched only `.../polymarket` (or `.../kalshi`) leaves and didn't create stray duplicate nominee nodes from a slug mismatch.
