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
 * - 0 -> "0%"
 * - >= 1 -> rounded integer "%"
 */
export function formatPctSummary(p: number | null): string {
  if (p === null || !Number.isFinite(p) || p < 0) return "—";
  if (p === 0) return "0%";
  if (p > 0 && p < 1) return "<1%";
  return `${Math.round(p)}%`;
}

/**
 * Format table/detail probability percentage:
 * - (0, 0.1) -> "<0.1%"
 * - [0.1, 1) -> "0.x%" (1 decimal)
 * - 0 -> "0%"
 * - >= 1 -> rounded integer "%"
 */
export function formatPctTable(p: number | null): string {
  if (p === null || !Number.isFinite(p) || p < 0) return "—";
  if (p === 0) return "0%";
  if (p > 0 && p < 0.1) return "<0.1%";
  if (p < 1) return `${p.toFixed(1)}%`;
  return `${Math.round(p)}%`;
}

/**
 * Canonical Rule 1: Headline `pct` uses Polymarket probability (stored to 2 decimals),
 * falling back to Kalshi if Polymarket lacks that contender.
 */
export function computeHeadlinePct(poly: number | null, kalshi: number | null): number {
  if (poly !== null && Number.isFinite(poly)) return roundTo(poly, 2);
  if (kalshi !== null && Number.isFinite(kalshi)) return roundTo(kalshi, 2);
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
    results.push({
      exactOff,
      item: {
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
      },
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
