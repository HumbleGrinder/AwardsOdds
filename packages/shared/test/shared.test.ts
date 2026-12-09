import { describe, expect, it } from "vitest";
import {
  amToDecimal,
  amToPct,
  amToPctExact,
  BoardSnapshotSchema,
  CategoryHistorySchema,
  compute24hChange,
  computeContenderAvgImpliedProb,
  computeHeadlinePct,
  computeOutliers,
  computeSlateParlay,
  formatAmericanOdds,
  formatDiscordBoard,
  formatPctSummary,
  formatPctTable,
  pctToAm,
  rankBookOffers,
  rankMovers,
  ShowsIndexSchema,
  type BoardSnapshot,
} from "../src/index.js";

describe("odds math primitives (Section 4)", () => {
  it("pctToAm converts probabilities accurately and handles boundaries", () => {
    expect(pctToAm(50)).toBe("-100");
    expect(pctToAm(60)).toBe("-150");
    expect(pctToAm(75)).toBe("-300");
    expect(pctToAm(40)).toBe("+150");
    expect(pctToAm(25)).toBe("+300");
    expect(pctToAm(20)).toBe("+400");
    expect(pctToAm(0)).toBe("—");
    expect(pctToAm(100)).toBe("—");
    expect(pctToAm(-10)).toBe("—");
    expect(pctToAm(105)).toBe("—");
    expect(pctToAm(Number.NaN)).toBe("—");
    expect(pctToAm(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("amToPct converts positive, negative, and string American odds to rounded integer %", () => {
    expect(amToPct("+100")).toBe(50);
    expect(amToPct(-100)).toBe(50);
    expect(amToPct("+300")).toBe(25);
    expect(amToPct("-300")).toBe(75);
    expect(amToPct("+185")).toBe(35);
    expect(amToPct("-150")).toBe(60);
    expect(amToPct(0)).toBe(0);
    expect(amToPct("—")).toBe(0);
    expect(amToPct("")).toBe(0);
  });

  it("amToPctExact preserves exact floating-point implied probability", () => {
    expect(amToPctExact("+185")).toBeCloseTo(35.0877, 3);
    expect(amToPctExact("-150")).toBeCloseTo(60.0, 5);
    expect(amToPctExact(300)).toBeCloseTo(25.0, 5);
    expect(amToPctExact(0)).toBe(0);
    expect(amToPctExact("invalid")).toBe(0);
  });

  it("amToDecimal computes payout multiplier cleanly across zero boundary", () => {
    expect(amToDecimal(185)).toBeCloseTo(2.85, 5);
    expect(amToDecimal(100)).toBeCloseTo(2.0, 5);
    expect(amToDecimal(-100)).toBeCloseTo(2.0, 5);
    expect(amToDecimal(-200)).toBeCloseTo(1.5, 5);
    expect(amToDecimal(150)).toBeGreaterThan(amToDecimal(-110));
    expect(amToDecimal(-110)).toBeGreaterThan(amToDecimal(-150));
  });

  it("formatAmericanOdds adds explicit plus sign for underdogs", () => {
    expect(formatAmericanOdds(185)).toBe("+185");
    expect(formatAmericanOdds(-140)).toBe("-140");
    expect(formatAmericanOdds(0)).toBe("—");
    expect(formatAmericanOdds(Number.NaN)).toBe("—");
  });

  it("computeHeadlinePct averages Polymarket and Kalshi when both exist and falls back cleanly", () => {
    expect(computeHeadlinePct(38.42, 36.0)).toBe(37.21);
    expect(computeHeadlinePct(42.5, null)).toBe(42.5);
    expect(computeHeadlinePct(null, 36.15)).toBe(36.15);
    expect(computeHeadlinePct(null, null)).toBe(0);
  });

  it("compute24hChange calculates 1-decimal percentage-point delta", () => {
    expect(compute24hChange(38.4, 36.0)).toBe(2.4);
    expect(compute24hChange(21.2, 22.7)).toBe(-1.5);
    expect(compute24hChange(25.0, 25.0)).toBe(0);
    expect(compute24hChange(30.0, null)).toBe(0);
    expect(compute24hChange(null, 30.0)).toBe(0);
  });
});

describe("sportsbook ranking & outlier contracts", () => {
  const now = Date.parse("2026-12-01T18:00:00Z");

  it("rankBookOffers filters stale/inactive quotes, deduplicates books, and picks best & second", () => {
    const { best, second, allBooks } = rankBookOffers(
      [
        // Older FanDuel quote that was superseded
        { book: "FanDuel", oddsAmerican: 210, capturedAt: "2026-12-01T08:00:00Z" },
        // Latest FanDuel quote
        { book: "FanDuel", oddsAmerican: 185, capturedAt: "2026-12-01T16:00:00Z" },
        // DraftKings quote
        { book: "DraftKings", oddsAmerican: 170, capturedAt: "2026-12-01T15:00:00Z" },
        // BetMGM worse price
        { book: "BetMGM", oddsAmerican: 150, capturedAt: "2026-12-01T14:00:00Z" },
        // Stale quote (> 48h old) - must be ignored
        { book: "BetOnline", oddsAmerican: 300, capturedAt: "2026-11-28T12:00:00Z" },
        // Inactive quote - must be ignored
        { book: "theScore", oddsAmerican: 250, isActive: false, capturedAt: "2026-12-01T17:00:00Z" },
      ],
      now,
      48
    );

    expect(best?.book).toBe("FanDuel");
    expect(best?.odds).toBe("+185");
    expect(second?.book).toBe("DraftKings");
    expect(second?.odds).toBe("+170");
    expect(allBooks).toHaveLength(3);
  });

  it("rankBookOffers returns second: null when only 1 book posts the category", () => {
    const { best, second } = rankBookOffers(
      [{ book: "FanDuel", oddsAmerican: -120, capturedAt: "2026-12-01T16:00:00Z" }],
      now,
      48
    );
    expect(best?.book).toBe("FanDuel");
    expect(best?.odds).toBe("-120");
    expect(second).toBeNull();
  });

  it("computeOutliers ignores poly < 3 dead lines, labels LONG/SHORT, and sorts by off desc", () => {
    const outliers = computeOutliers([
      {
        contenderId: 1,
        name: "The Odyssey",
        cat: "Best Picture",
        catSlug: "best-picture",
        pic: false,
        poly: 41.4,
        bestBook: {
          book: "FanDuel",
          odds: "+185",
          oddsNum: 185,
          imp: 35.09,
          capturedAt: "2026-12-01T16:00:00Z",
        },
      },
      {
        contenderId: 2,
        name: "Dune: Part Three",
        cat: "Best Picture",
        catSlug: "best-picture",
        pic: false,
        poly: 22.0,
        bestBook: {
          book: "DraftKings",
          odds: "+230",
          oddsNum: 230,
          imp: 30.3,
          capturedAt: "2026-12-01T16:00:00Z",
        },
      },
      {
        // Dead line (< 3% poly) must be ignored even with huge gap
        contenderId: 3,
        name: "Longshot Film",
        cat: "Best Picture",
        catSlug: "best-picture",
        pic: false,
        poly: 2.5,
        bestBook: {
          book: "FanDuel",
          odds: "+400",
          oddsNum: 400,
          imp: 20.0,
          capturedAt: "2026-12-01T16:00:00Z",
        },
      },
    ]);

    expect(outliers).toHaveLength(2);
    // Dune: |22.0 - 30.303| = 8.3% SHORT
    expect(outliers[0]?.name).toBe("Dune: Part Three");
    expect(outliers[0]?.dir).toBe("SHORT");
    expect(outliers[0]?.off).toBe(8.3);
    // Odyssey: |41.4 - 35.0877| = 6.3% LONG
    expect(outliers[1]?.name).toBe("The Odyssey");
    expect(outliers[1]?.dir).toBe("LONG");
    expect(outliers[1]?.off).toBe(6.3);
  });

  it("rankMovers filters flat lines and sorts by |chg| descending", () => {
    const movers = rankMovers([
      { contenderId: 1, name: "A", cat: "Best Picture", catSlug: "best-picture", chg: 1.4, pct: 30 },
      { contenderId: 2, name: "B", cat: "Best Actor", catSlug: "best-actor", chg: -3.8, pct: 25 },
      { contenderId: 3, name: "C", cat: "Best Actress", catSlug: "best-actress", chg: 0.0, pct: 40 },
    ]);
    expect(movers).toHaveLength(2);
    expect(movers[0]?.name).toBe("B");
    expect(movers[1]?.name).toBe("A");
  });
});

describe("Discord plain-text export & Zod contracts", () => {
  const sampleBoard: BoardSnapshot = {
    version: "5.2",
    showSlug: "critics-choice",
    showName: "32nd Critics Choice Awards",
    showShortName: "Critics Choice",
    ceremonyDate: "2027-01-10",
    generatedAt: "2026-12-01T18:00:00Z",
    staleAfterHours: 30,
    movers: [
      { contenderId: 1, name: "The Odyssey", cat: "Best Picture", catSlug: "best-picture", chg: 3.2 },
      { contenderId: 2, name: "Matt Damon", cat: "Best Actor", catSlug: "best-actor", chg: 2.1 },
      { contenderId: 3, name: "Zendaya", cat: "Best Actress", catSlug: "best-actress", chg: 1.4 },
      { contenderId: 4, name: "Digger", cat: "Best Picture", catSlug: "best-picture", chg: -2.4 },
      { contenderId: 5, name: "Tom Cruise", cat: "Best Actor", catSlug: "best-actor", chg: -1.3 },
    ],
    categories: [
      {
        slug: "best-picture",
        name: "Best Picture",
        shortName: "Best Picture",
        sub: "the big one",
        contenders: [
          {
            id: 1,
            slug: "the-odyssey",
            name: "The Odyssey",
            sub: "Christopher Nolan · Universal",
            pic: false,
            pct: 38.2,
            chg: 3.2,
            kalshi: 37.0,
            poly: 38.2,
            best: {
              book: "FanDuel",
              odds: "+185",
              oddsNum: 185,
              imp: 35.09,
              capturedAt: "2026-12-01T16:00:00Z",
            },
            second: null,
          },
        ],
      },
      {
        slug: "best-actor",
        name: "Best Actor",
        shortName: "Best Actor",
        sub: "leading actor",
        contenders: [
          {
            id: 2,
            slug: "matt-damon",
            name: "Matt Damon",
            sub: "The Odyssey",
            pic: true,
            pct: 34.0,
            chg: -1.1,
            kalshi: 33.0,
            poly: 34.0,
            best: null,
            second: null,
          },
        ],
      },
    ],
    outliers: [
      {
        contenderId: 1,
        name: "The Odyssey",
        cat: "Best Picture",
        catSlug: "best-picture",
        book: "FanDuel",
        odds: "+185",
        poly: 38.2,
        off: 3.1,
        dir: "LONG",
        pic: false,
      },
    ],
  };

  it("validates BoardSnapshot, ShowsIndex, and CategoryHistory schemas strictly", () => {
    expect(() => BoardSnapshotSchema.parse(sampleBoard)).not.toThrow();

    expect(() =>
      ShowsIndexSchema.parse({
        version: "5.2",
        generatedAt: "2026-12-01T18:00:00Z",
        shows: [
          {
            slug: "critics-choice",
            name: "32nd Critics Choice Awards",
            shortName: "Critics Choice",
            subtitle: "film categories only",
            ceremonyDate: "2027-01-10",
            status: "live",
            categoryCount: 8,
            generatedAt: "2026-12-01T18:00:00Z",
            headline: { category: "Best Picture", leader: "The Odyssey", pct: 38 },
            topOutlier: { name: "The Odyssey", book: "FanDuel", odds: "+185", off: 3.1 },
          },
        ],
      })
    ).not.toThrow();

    expect(() =>
      CategoryHistorySchema.parse({
        showSlug: "critics-choice",
        categorySlug: "best-picture",
        generatedAt: "2026-12-01T18:00:00Z",
        catalysts: [{ date: "2026-12-12", label: "Noms · Dec 12" }],
        series: {
          "the-odyssey": {
            contenderId: 1,
            name: "The Odyssey",
            polymarket: [["2026-11-25", 35.0], ["2026-12-01", 38.2]],
            kalshi: [["2026-11-25", 34.0], ["2026-12-01", 37.0]],
          },
        },
      })
    ).not.toThrow();
  });

  it("formats exact Discord plain-text copy template (Section 3.7)", () => {
    const text = formatDiscordBoard(sampleBoard, "4h ago");
    expect(text).toBe(
      [
        "🏆 THE BOARD (CRITICS CHOICE) — 4h ago",
        "movers: 🚀 The Odyssey +3.2% · 🚀 Matt Damon +2.1% · 🚀 Zendaya +1.4%  |  📉 Digger -2.4% · 📉 Tom Cruise -1.3%",
        "",
        "Best Picture — The Odyssey 38% poly (+3.2%)",
        "Best Actor — Matt Damon 34% poly (-1.1%)",
        "",
        "widest outliers:",
        "The Odyssey +185 @ FanDuel vs poly 38% (3.1% off)",
      ].join("\n")
    );
  });

  it("formats sub-1% and single-digit odds and handles Kalshi-only leaders + pre-sportsbook boards in Discord export", () => {
    expect(formatPctSummary(0)).toBe("0%");
    expect(formatPctSummary(0.42)).toBe("<1%");
    expect(formatPctSummary(0.04)).toBe("<1%");
    expect(formatPctSummary(2.42)).toBe("2.4%");
    expect(formatPctSummary(9.6)).toBe("9.6%");
    expect(formatPctSummary(38.4)).toBe("38%");

    expect(formatPctTable(0)).toBe("0%");
    expect(formatPctTable(0.42)).toBe("0.4%");
    expect(formatPctTable(0.04)).toBe("<0.1%");
    expect(formatPctTable(2.42)).toBe("2.4%");
    expect(formatPctTable(38.4)).toBe("38%");

    const preBookBoard: BoardSnapshot = {
      ...sampleBoard,
      outliers: [],
      categories: [
        {
          slug: "best-original-screenplay",
          name: "Best Original Screenplay",
          shortName: "Orig. Screenplay",
          sub: "",
          contenders: [
            {
              id: 30,
              slug: "kalshi-leader",
              name: "Marty Supreme",
              sub: "",
              pic: false,
              pct: 42.0,
              chg: 4.5,
              kalshi: 42.0,
              poly: null,
              best: null,
              second: null,
            },
          ],
        },
        {
          slug: "best-picture",
          name: "Best Picture",
          shortName: "Best Picture",
          sub: "",
          contenders: [
            {
              id: 31,
              slug: "longshot-leader",
              name: "Tiny Indie",
              sub: "",
              pic: false,
              pct: 0.6,
              chg: 0.0,
              kalshi: 0.5,
              poly: 0.6,
              best: null,
              second: null,
            },
          ],
        },
      ],
    };

    const text = formatDiscordBoard(preBookBoard, "12m ago");
    expect(text).toContain("Best Original Screenplay — Marty Supreme 42% kalshi (+4.5%)");
    expect(text).toContain("Best Picture — Tiny Indie <1% poly (+0.0%)");
    expect(text).not.toContain("widest outliers:");
  });

  it("computes average nomination probability and raw independent slate parlay math", () => {
    expect(computeContenderAvgImpliedProb(80, 90, 80)).toBe(85);
    expect(computeContenderAvgImpliedProb(null, 62.5, 62.5)).toBe(62.5);
    expect(computeContenderAvgImpliedProb(74, null, 74)).toBe(74);

    expect(computeSlateParlay([])).toEqual({
      count: 0,
      combinedProb: 0,
      combinedPct: 0,
      oneInX: null,
      americanOdds: "—",
    });

    // 50% * 50% = 25% -> +300 (1 in 4)
    const twoPick = computeSlateParlay([50, 50]);
    expect(twoPick.count).toBe(2);
    expect(twoPick.combinedPct).toBeCloseTo(25, 4);
    expect(twoPick.oneInX).toBe(4);
    expect(twoPick.americanOdds).toBe("+300");

    // 80% * 80% = 64% -> -178 (1 in 2)
    const favParlay = computeSlateParlay([80, 80]);
    expect(favParlay.combinedPct).toBeCloseTo(64, 4);
    expect(favParlay.americanOdds).toBe("-178");
  });
});
