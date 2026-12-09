import type { BookOffer, MoverItem, OutlierItem } from "./schemas.js";

/**
 * Convert implied probability percentage (0 < p < 100) to American odds string.
 */
export function pctToAm(p: number): string {
  if (!Number.isFinite(p) || p <= 0 || p >= 100) return "—";
  if (p >= 50) return "-" + Math.round((p / (100 - p)) * 100);
  return "+" + Math.round(((100 - p) / p) * 100);
}

/**
 * Convert American odds (number or string like "+185" or "-150") to rounded integer implied %.
 */
export function amToPct(odds: string | number): number {
  const n = typeof odds === "number" ? odds : parseFloat(String(odds).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n) || n === 0) return 0;
  if (n > 0) return Math.round((100 / (n + 100)) * 100);
  return Math.round((Math.abs(n) / (Math.abs(n) + 100)) * 100);
}

/**
 * Convert American odds (number or string) to exact unrounded implied %.
 */
export function amToPctExact(odds: string | number): number {
  const n = typeof odds === "number" ? odds : parseFloat(String(odds).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n) || n === 0) return 0;
  if (n > 0) return (100 / (n + 100)) * 100;
  return (Math.abs(n) / (Math.abs(n) + 100)) * 100;
}

/**
 * Convert numeric American odds to decimal payout multiplier.
 * Higher decimal multiplier = better price for the bettor.
 */
export function amToDecimal(odds: number): number {
  return odds > 0 ? 1 + odds / 100 : 1 + 100 / Math.abs(odds);
}

/**
 * Format signed numeric American odds with explicit '+' for positive numbers.
 */
export function formatAmericanOdds(odds: number): string {
  if (!Number.isFinite(odds) || odds === 0) return "—";
  const rounded = Math.round(odds);
  return rounded > 0 ? `+${rounded}` : `${rounded}`;
}

/**
 * Round a number to `decimals` decimal places cleanly.
 */
export function roundTo(val: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

/**
 * Format headline/summary probability percentage:
 * - (0, 1) -> "<1%"
 * - [1, 10) -> "x.x%" (1 decimal for single-digit nuance)
 * - 0 -> "0%"
 * - >= 10 -> rounded integer "%"
 */
export function formatPctSummary(p: number | null): string {
  if (p === null || !Number.isFinite(p) || p < 0) return "—";
  if (p === 0) return "0%";
  if (p > 0 && p < 1) return "<1%";
  if (p < 10) return `${p.toFixed(1)}%`;
  return `${Math.round(p)}%`;
}

/**
 * Format table/detail probability percentage:
 * - (0, 0.1) -> "<0.1%"
 * - [0.1, 10) -> "x.x%" (1 decimal for sub-10% nuance)
 * - 0 -> "0%"
 * - >= 10 -> rounded integer "%"
 */
export function formatPctTable(p: number | null): string {
  if (p === null || !Number.isFinite(p) || p < 0) return "—";
  if (p === 0) return "0%";
  if (p > 0 && p < 0.1) return "<0.1%";
  if (p < 10) return `${p.toFixed(1)}%`;
  return `${Math.round(p)}%`;
}

/**
 * Average implied probability across Polymarket and Kalshi for a nomination contender.
 */
export function computeContenderAvgImpliedProb(
  poly: number | null,
  kalshi: number | null,
  fallbackPct: number = 0
): number {
  const validPoly = poly !== null && Number.isFinite(poly) && poly > 0 ? poly : null;
  const validKalshi = kalshi !== null && Number.isFinite(kalshi) && kalshi > 0 ? kalshi : null;
  if (validPoly !== null && validKalshi !== null) {
    return roundTo((validPoly + validKalshi) / 2, 2);
  }
  if (validPoly !== null) return roundTo(validPoly, 2);
  if (validKalshi !== null) return roundTo(validKalshi, 2);
  return Number.isFinite(fallbackPct) && fallbackPct > 0 ? roundTo(fallbackPct, 2) : 0;
}

export interface SlateParlayResult {
  count: number;
  combinedProb: number;
  combinedPct: number;
  oneInX: number | null;
  americanOdds: string;
}

/**
 * Raw independent probability multiplication for "Build Your Own Nominations" slate parlay.
 */
export function computeSlateParlay(probsPct: number[]): SlateParlayResult {
  if (probsPct.length === 0) {
    return {
      count: 0,
      combinedProb: 0,
      combinedPct: 0,
      oneInX: null,
      americanOdds: "—",
    };
  }

  let combinedProb = 1;
  for (const pct of probsPct) {
    if (!Number.isFinite(pct) || pct <= 0) {
      combinedProb = 0;
      break;
    }
    const clamped = Math.min(99.9, Math.max(0.01, pct));
    combinedProb *= clamped / 100;
  }

  const combinedPct = combinedProb * 100;
  const oneInX = combinedProb > 0 ? Math.max(1, Math.round(1 / combinedProb)) : null;

  let americanOdds = "—";
  if (combinedProb > 0 && combinedProb < 1) {
    if (combinedProb >= 0.5) {
      americanOdds = `-${Math.round((combinedProb / (1 - combinedProb)) * 100).toLocaleString("en-US")}`;
    } else {
      americanOdds = `+${Math.round(((1 - combinedProb) / combinedProb) * 100).toLocaleString("en-US")}`;
    }
  }

  return {
    count: probsPct.length,
    combinedProb,
    combinedPct,
    oneInX,
    americanOdds,
  };
}

/**
 * Canonical Rule 1: Headline `pct` uses Polymarket probability (stored to 2 decimals),
 * falling back to Kalshi if Polymarket lacks that contender.
 */
export function computeHeadlinePct(poly: number | null, kalshi: number | null): number {
  const hasPoly = poly !== null && Number.isFinite(poly);
  const hasKalshi = kalshi !== null && Number.isFinite(kalshi);
  if (hasPoly && hasKalshi) return roundTo((poly + kalshi) / 2, 2);
  if (hasPoly) return roundTo(poly, 2);
  if (hasKalshi) return roundTo(kalshi, 2);
  return 0;
}

/**
 * Canonical Rule 2: 24h Move (`chg`) = current_pct - pct_24h_ago (1 decimal).
 * Uses Polymarket when available, or Kalshi for Kalshi-only contenders.
 */
export function compute24hChange(
  currentPct: number | null,
  prev24hPct: number | null
): number {
  if (
    currentPct === null ||
    prev24hPct === null ||
    !Number.isFinite(currentPct) ||
    !Number.isFinite(prev24hPct)
  ) {
    return 0;
  }
  const diff = roundTo(currentPct - prev24hPct, 1);
  return Object.is(diff, -0) ? 0 : diff;
}

export interface RawBookQuoteInput {
  book: string;
  oddsAmerican: number;
  isActive?: boolean;
  capturedAt: string | Date;
}

/**
 * Canonical Rule 3: Best & 2nd Best Book
 * - Filter active quotes within freshness window (`<= 48h` by default)
 * - Keep latest quote per unique canonical book
 * - Sort descending by `amToDecimal(odds_american)`
 * - Top unique book = `best`, second unique book = `second` (or `null` if <= 1 book)
 */
export function rankBookOffers(
  quotes: RawBookQuoteInput[],
  refTimeMs: number = Date.now(),
  freshnessHours: number = 48
): { best: BookOffer | null; second: BookOffer | null; allBooks: BookOffer[] } {
  const cutoffMs = refTimeMs - freshnessHours * 3600 * 1000;
  const latestByBook = new Map<string, { quote: RawBookQuoteInput; ts: number }>();

  for (const q of quotes) {
    if (q.isActive === false) continue;
    if (!Number.isFinite(q.oddsAmerican) || (q.oddsAmerican > -100 && q.oddsAmerican < 100)) {
      continue;
    }
    const ts = q.capturedAt instanceof Date ? q.capturedAt.getTime() : Date.parse(q.capturedAt);
    if (!Number.isFinite(ts) || ts < cutoffMs) continue;

    const existing = latestByBook.get(q.book);
    if (!existing || ts >= existing.ts) {
      latestByBook.set(q.book, { quote: q, ts });
    }
  }

  const offers: BookOffer[] = Array.from(latestByBook.values())
    .sort((a, b) => {
      const decDiff = amToDecimal(b.quote.oddsAmerican) - amToDecimal(a.quote.oddsAmerican);
      if (Math.abs(decDiff) > 1e-9) return decDiff;
      return a.quote.book.localeCompare(b.quote.book);
    })
    .map(({ quote, ts }) => ({
      book: quote.book,
      odds: formatAmericanOdds(quote.oddsAmerican),
      oddsNum: Math.round(quote.oddsAmerican),
      imp: roundTo(amToPctExact(quote.oddsAmerican), 2),
      capturedAt: new Date(ts).toISOString(),
    }));

  return {
    best: offers[0] ?? null,
    second: offers[1] ?? null,
    allBooks: offers,
  };
}

export interface OutlierCandidateInput {
  contenderId: number;
  name: string;
  cat: string;
  catSlug: string;
  pic: boolean;
  img?: string;
  poly: number | null;
  bestBook: BookOffer | null;
}

/**
 * Canonical Rule 4: Outliers (`book vs poly`)
 * - `diff = poly_pct - amToPctExact(odds_american)`
 * - `off = Math.abs(diff)` (rounded to 1 decimal)
 * - `dir = diff > 0 ? "LONG" : "SHORT"`
 * - Ignore dead lines (`poly_pct < 3`). Rank descending by `off`.
 */
export function computeOutliers(
  candidates: OutlierCandidateInput[],
  limit: number = 6
): OutlierItem[] {
  const results: Array<{ item: OutlierItem; exactOff: number }> = [];

  for (const c of candidates) {
    if (c.poly === null || !Number.isFinite(c.poly) || c.poly < 3) continue;
    if (!c.bestBook) continue;

    const diff = c.poly - amToPctExact(c.bestBook.oddsNum);
    const exactOff = Math.abs(diff);
    const off = roundTo(exactOff, 1);
    if (off <= 0) continue;

    const dir: "LONG" | "SHORT" = diff > 0 ? "LONG" : "SHORT";
    const item: OutlierItem = {
      contenderId: c.contenderId,
      name: c.name,
      cat: c.cat,
      catSlug: c.catSlug,
      book: c.bestBook.book,
      odds: c.bestBook.odds,
      poly: roundTo(c.poly, 2),
      off,
      dir,
      pic: c.pic,
      ...(c.img ? { img: c.img } : {}),
    };
    results.push({
      exactOff,
      item,
    });
  }

  results.sort((a, b) => {
    if (b.item.off !== a.item.off) return b.item.off - a.item.off;
    if (b.exactOff !== a.exactOff) return b.exactOff - a.exactOff;
    return b.item.poly - a.item.poly;
  });

  return results.slice(0, limit).map((r) => r.item);
}

export interface MoverCandidateInput {
  contenderId: number;
  name: string;
  cat: string;
  catSlug: string;
  chg: number;
  pct: number;
}

/**
 * Rank top 24h movers across a show board by absolute change descending.
 */
export function rankMovers(candidates: MoverCandidateInput[], limit: number = 10): MoverItem[] {
  return candidates
    .filter((c) => Number.isFinite(c.chg) && Math.abs(c.chg) >= 0.1)
    .sort((a, b) => {
      const absDiff = Math.abs(b.chg) - Math.abs(a.chg);
      if (Math.abs(absDiff) > 1e-9) return absDiff;
      return b.pct - a.pct;
    })
    .slice(0, limit)
    .map((c) => ({
      contenderId: c.contenderId,
      name: c.name,
      cat: c.cat,
      catSlug: c.catSlug,
      chg: roundTo(c.chg, 1),
    }));
}
