import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BoardSnapshotSchema,
  CategoryHistorySchema,
  OverrideShowSchema,
  ShowsIndexSchema,
} from "@awardsodds/shared";
import { REPO_ROOT } from "../src/db.js";
import { compileAllSnapshots, overridesToRawInputs } from "../src/publish.js";

describe("publish.ts static snapshot compiler", () => {
  it("compiles critics-choice and oscars overrides into valid Zod snapshots (film-only, zero TV)", () => {
    const ccRaw = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "publisher/overrides/critics-choice.json"), "utf8")
    );
    const oscarsRaw = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "publisher/overrides/oscars.json"), "utf8")
    );

    const cc = OverrideShowSchema.parse(ccRaw);
    const oscars = OverrideShowSchema.parse(oscarsRaw);

    const refDate = new Date("2026-12-01T18:00:00Z");
    const rawInputs = overridesToRawInputs([cc, oscars], refDate);
    const compiled = compileAllSnapshots(rawInputs, refDate);

    expect(() => ShowsIndexSchema.parse(compiled.showsIndex)).not.toThrow();
    expect(compiled.showsIndex.shows).toHaveLength(2);
    expect(compiled.showsIndex.shows[0]?.slug).toBe("critics-choice");
    expect(compiled.showsIndex.shows[1]?.slug).toBe("oscars");

    for (const slug of ["critics-choice", "oscars"]) {
      const board = compiled.boards[slug];
      expect(board).toBeDefined();
      expect(() => BoardSnapshotSchema.parse(board)).not.toThrow();
      expect(board!.categories).toHaveLength(8);

      // Verify zero TV categories
      for (const cat of board!.categories) {
        expect(cat.name.toLowerCase()).not.toMatch(/series|television|drama series|comedy series/);
        const hist = compiled.histories[slug]?.[cat.slug];
        expect(hist).toBeDefined();
        expect(() => CategoryHistorySchema.parse(hist)).not.toThrow();
      }

      expect(board!.movers.length).toBeGreaterThan(0);
      expect(board!.outliers.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("handles upcoming shows cleanly with null board pulse fields", () => {
    const refDate = new Date("2026-12-01T18:00:00Z");
    const compiled = compileAllSnapshots(
      [
        {
          id: 99,
          slug: "bafta",
          name: "80th BAFTA Film Awards",
          shortName: "BAFTA",
          subtitle: "film categories only",
          ceremonyDate: "2027-02-21",
          status: "upcoming",
          sortOrder: 30,
          staleAfterHours: 30,
          catalysts: [],
          categories: [],
        },
      ],
      refDate
    );

    expect(compiled.showsIndex.shows).toHaveLength(1);
    expect(compiled.showsIndex.shows[0]?.status).toBe("upcoming");
    expect(compiled.showsIndex.shows[0]?.headline).toBeNull();
    expect(compiled.boards["bafta"]).toBeUndefined();
  });

  it("omits contenders with zero live quotes and categories with zero quoted contenders", () => {
    const refDate = new Date("2026-12-01T18:00:00Z");
    const compiled = compileAllSnapshots(
      [
        {
          id: 1,
          slug: "oscars",
          name: "99th Oscars",
          shortName: "Oscars",
          subtitle: "film categories only",
          ceremonyDate: "2027-03-14",
          status: "live",
          sortOrder: 10,
          staleAfterHours: 30,
          catalysts: [],
          categories: [
            {
              id: 10,
              slug: "best-picture",
              name: "Best Picture",
              shortName: "Best Picture",
              subtitle: "the big one",
              sortOrder: 10,
              isPersonCat: false,
              contenders: [
                {
                  id: 101,
                  slug: "the-odyssey",
                  name: "The Odyssey",
                  filmSub: "Universal",
                  hasPic: false,
                  marketSnapshots: [
                    { source: "polymarket", probPct: 35.5, capturedAt: "2026-12-01T17:00:00Z" },
                  ],
                  bookQuotes: [],
                },
                {
                  id: 102,
                  slug: "unpolled-film",
                  name: "Unpolled Film",
                  filmSub: "Indie",
                  hasPic: false,
                  marketSnapshots: [],
                  bookQuotes: [],
                },
              ],
            },
            {
              id: 11,
              slug: "best-supporting-actor",
              name: "Best Supporting Actor",
              shortName: "Best Supp. Actor",
              subtitle: "",
              sortOrder: 20,
              isPersonCat: true,
              contenders: [
                {
                  id: 201,
                  slug: "unpolled-actor",
                  name: "Unpolled Actor",
                  filmSub: "",
                  hasPic: true,
                  marketSnapshots: [],
                  bookQuotes: [],
                },
              ],
            },
          ],
        },
      ],
      refDate
    );

    const board = compiled.boards["oscars"];
    expect(board).toBeDefined();
    expect(board!.categories).toHaveLength(1);
    expect(board!.categories[0]!.slug).toBe("best-picture");
    expect(board!.categories[0]!.contenders.map((c) => c.slug)).toEqual(["the-odyssey"]);
    expect(compiled.histories["oscars"]?.["best-picture"]?.series["unpolled-film"]).toBeUndefined();
    expect(compiled.histories["oscars"]?.["best-supporting-actor"]).toBeUndefined();
  });

  it("includes contenders with only Kalshi or only active sportsbook quotes", () => {
    const refDate = new Date("2026-12-01T18:00:00Z");
    const compiled = compileAllSnapshots(
      [
        {
          id: 1,
          slug: "oscars",
          name: "99th Oscars",
          shortName: "Oscars",
          subtitle: "film categories only",
          ceremonyDate: "2027-03-14",
          status: "live",
          sortOrder: 10,
          staleAfterHours: 30,
          catalysts: [],
          categories: [
            {
              id: 10,
              slug: "best-picture",
              name: "Best Picture",
              shortName: "Best Picture",
              subtitle: "",
              sortOrder: 10,
              isPersonCat: false,
              contenders: [
                {
                  id: 101,
                  slug: "kalshi-only",
                  name: "Kalshi Only",
                  filmSub: "",
                  hasPic: false,
                  marketSnapshots: [
                    { source: "kalshi", probPct: 24.0, capturedAt: "2026-12-01T17:30:00Z" },
                  ],
                  bookQuotes: [],
                },
                {
                  id: 102,
                  slug: "book-only",
                  name: "Book Only",
                  filmSub: "",
                  hasPic: false,
                  marketSnapshots: [],
                  bookQuotes: [
                    {
                      book: "FanDuel",
                      oddsAmerican: 300,
                      isActive: true,
                      capturedAt: "2026-12-01T17:00:00Z",
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      refDate
    );

    const contenders = compiled.boards["oscars"]?.categories[0]?.contenders ?? [];
    expect(contenders.map((c) => c.slug)).toEqual(["kalshi-only", "book-only"]);
    expect(contenders[0]?.pct).toBe(24);
    expect(contenders[1]?.best?.book).toBe("FanDuel");
  });

  it("falls back to Kalshi 24h change when Polymarket is null and emits hybrid 48h intraday + daily history", () => {
    const refDate = new Date("2026-12-07T18:00:00Z");
    const compiled = compileAllSnapshots(
      [
        {
          id: 2,
          slug: "critics-choice",
          name: "32nd Critics Choice Awards",
          shortName: "Critics Choice",
          subtitle: "film categories only",
          ceremonyDate: "2027-01-10",
          status: "live",
          sortOrder: 10,
          staleAfterHours: 30,
          catalysts: [],
          categories: [
            {
              id: 20,
              slug: "best-original-screenplay",
              name: "Best Original Screenplay",
              shortName: "Orig. Screenplay",
              subtitle: "",
              sortOrder: 70,
              isPersonCat: false,
              contenders: [
                {
                  id: 301,
                  slug: "marty-supreme",
                  name: "Marty Supreme",
                  filmSub: "",
                  hasPic: false,
                  marketSnapshots: [
                    // > 48h ago: should collapse to 1 daily point per UTC day (latest wins)
                    { source: "kalshi", probPct: 31.0, capturedAt: "2026-12-04T10:00:00Z" },
                    { source: "kalshi", probPct: 33.5, capturedAt: "2026-12-04T22:00:00Z" },
                    // ~24h ago (within [18h, 36h] and within 48h): preserves intraday timestamp & drives chg
                    { source: "kalshi", probPct: 35.0, capturedAt: "2026-12-06T18:00:00Z" },
                    // Intraday within last 48h: preserves 30-min timestamps
                    { source: "kalshi", probPct: 37.5, capturedAt: "2026-12-07T17:30:00Z" },
                    { source: "kalshi", probPct: 39.2, capturedAt: "2026-12-07T18:00:00Z" },
                  ],
                  bookQuotes: [],
                },
              ],
            },
          ],
        },
      ],
      refDate
    );

    const contender =
      compiled.boards["critics-choice"]?.categories[0]?.contenders[0];
    expect(contender?.poly).toBeNull();
    expect(contender?.kalshi).toBe(39.2);
    expect(contender?.pct).toBe(39.2);
    expect(contender?.chg).toBe(4.2); // 39.2 - 35.0 from Kalshi [18h, 36h] lookback

    const series =
      compiled.histories["critics-choice"]?.["best-original-screenplay"]?.series[
        "marty-supreme"
      ];
    expect(series?.polymarket).toEqual([]);
    expect(series?.kalshi).toEqual([
      ["2026-12-04", 33.5],
      ["2026-12-06T18:00:00Z", 35],
      ["2026-12-07T17:30:00Z", 37.5],
      ["2026-12-07T18:00:00Z", 39.2],
    ]);
  });

  it("compiles oscars-nominations separately from winner boards and sets hasNominations on oscars", () => {
    const oscarsRaw = OverrideShowSchema.parse(
      JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, "publisher/overrides/oscars.json"), "utf8")
      )
    );
    const nomRaw = OverrideShowSchema.parse(
      JSON.parse(
        fs.readFileSync(
          path.join(REPO_ROOT, "publisher/overrides/oscars-nominations.json"),
          "utf8"
        )
      )
    );

    const refDate = new Date("2026-12-07T18:00:00Z");
    const compiled = compileAllSnapshots(
      overridesToRawInputs([oscarsRaw, nomRaw], refDate),
      refDate
    );

    // Winner showsIndex excludes oscars-nominations and marks oscars.hasNominations = true
    expect(compiled.showsIndex.shows.map((s) => s.slug)).toEqual(["oscars"]);
    expect(compiled.showsIndex.shows[0]?.hasNominations).toBe(true);
    expect(compiled.boards["oscars-nominations"]).toBeUndefined();

    const nomBoard = compiled.nominations["oscars"];
    expect(nomBoard).toBeDefined();
    expect(nomBoard?.categories).toHaveLength(8);
    expect(nomBoard?.categories[0]?.slug).toBe("best-picture");
    expect(nomBoard?.categories[0]?.slotLimit).toBe(10);
    expect(nomBoard?.categories[1]?.slotLimit).toBe(5);
    expect(compiled.histories["oscars-nominations"]?.["best-picture"]).toBeDefined();
  });
});

import { evaluatePublishGate } from "../src/pi-sync.js";

describe("pi-sync delta gate (workflow_dispatch / git push gating)", () => {
  const refDate = new Date("2026-12-01T18:00:00Z");
  const ccRaw = OverrideShowSchema.parse(
    JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "publisher/overrides/critics-choice.json"), "utf8")
    )
  );
  const baseCompiled = compileAllSnapshots(overridesToRawInputs([ccRaw], refDate), refDate);

  it("skips publish when max Δprob < 1.0%, zero book changes, and snapshot age < 6h", () => {
    const slightlyMoved = structuredClone(ccRaw);
    slightlyMoved.categories[0]!.contenders[0]!.polyPct = 39.8; // +0.4% (< 1.0% threshold)
    const nextDate = new Date("2026-12-01T20:00:00Z"); // 2h later (< 6h heartbeat)
    const nextCompiled = compileAllSnapshots(
      overridesToRawInputs([slightlyMoved], nextDate),
      nextDate
    );

    const decision = evaluatePublishGate(baseCompiled.boards, nextCompiled.boards, {
      minProbDelta: 1.0,
      maxAgeHours: 6.0,
      nowMs: nextDate.getTime(),
    });
    expect(decision.shouldPublish).toBe(false);
    expect(decision.maxProbDelta).toBeCloseTo(0.4, 2);
    expect(decision.bookChanges).toBe(0);
  });

  it("triggers publish immediately when any contender moves >= 1.0%", () => {
    const moved = structuredClone(ccRaw);
    moved.categories[0]!.contenders[0]!.polyPct = 41.0; // +1.6% (>= 1.0%)
    const nextDate = new Date("2026-12-01T19:00:00Z");
    const nextCompiled = compileAllSnapshots(overridesToRawInputs([moved], nextDate), nextDate);

    const decision = evaluatePublishGate(baseCompiled.boards, nextCompiled.boards, {
      minProbDelta: 1.0,
      maxAgeHours: 6.0,
      nowMs: nextDate.getTime(),
    });
    expect(decision.shouldPublish).toBe(true);
    expect(decision.maxProbDelta).toBeCloseTo(1.6, 2);
  });

  it("triggers publish immediately when any sportsbook quote changes even if poly is flat", () => {
    const bookUpdated = structuredClone(ccRaw);
    bookUpdated.categories[0]!.contenders[0]!.books[0]!.oddsAmerican = 215; // FD +205 -> +215
    const nextDate = new Date("2026-12-01T18:30:00Z");
    const nextCompiled = compileAllSnapshots(
      overridesToRawInputs([bookUpdated], nextDate),
      nextDate
    );

    const decision = evaluatePublishGate(baseCompiled.boards, nextCompiled.boards, {
      minProbDelta: 1.0,
      maxAgeHours: 6.0,
      nowMs: nextDate.getTime(),
    });
    expect(decision.shouldPublish).toBe(true);
    expect(decision.bookChanges).toBe(1);
  });

  it("triggers heartbeat publish when snapshot age >= maxAgeHours (6h) even on flat days", () => {
    const sevenHoursLater = new Date("2026-12-02T01:00:00Z");
    const nextCompiled = compileAllSnapshots(
      overridesToRawInputs([ccRaw], sevenHoursLater),
      sevenHoursLater
    );

    const decision = evaluatePublishGate(baseCompiled.boards, nextCompiled.boards, {
      minProbDelta: 1.0,
      maxAgeHours: 6.0,
      nowMs: sevenHoursLater.getTime(),
    });
    expect(decision.shouldPublish).toBe(true);
    expect(decision.oldestAgeHours).toBeCloseTo(7.0, 1);
  });
});
