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
