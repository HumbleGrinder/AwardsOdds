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
