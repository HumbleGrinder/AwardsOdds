import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BoardSnapshotSchema, type BoardSnapshot } from "@awardsodds/shared";
import { badge, BOOKS, getBookStyle, hasAnyBooks } from "../src/lib/books.js";
import { FILTERS, headshot, renderHeroVisual } from "../src/lib/portrait.js";
import {
  daysUntilCeremony,
  formatLiveHubCountdown,
  formatSmartAge,
  isSnapshotStale,
} from "../src/lib/time.js";
import { normalizePath, parseRoute } from "../src/router.js";
import { collectBoardBooks } from "../src/views/fulltable.js";
import { renderTerminalTablesHtml } from "../src/views/terminal.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("frontend routing, badges, portraits, and terminal parity", () => {
  it("parses clean URLs, trailing slashes, and ?view query params", () => {
    expect(normalizePath("/")).toBe("/");
    expect(normalizePath("/critics-choice/")).toBe("/critics-choice");
    expect(parseRoute("/", "")).toEqual({ kind: "hub" });
    expect(parseRoute("/critics-choice", "")).toEqual({
      kind: "board",
      showSlug: "critics-choice",
      view: "cinema",
    });
    expect(parseRoute("/oscars/", "?view=terminal")).toEqual({
      kind: "board",
      showSlug: "oscars",
      view: "terminal",
    });
    expect(parseRoute("/critics-choice/table", "")).toEqual({
      kind: "table",
      showSlug: "critics-choice",
    });
    expect(parseRoute("/oscars/nominations", "")).toEqual({
      kind: "nominations",
      showSlug: "oscars",
      builder: false,
    });
    expect(parseRoute("/oscars/nominations/", "?mode=builder")).toEqual({
      kind: "nominations",
      showSlug: "oscars",
      builder: true,
    });
    expect(parseRoute("/unknown/deep/path", "").kind).toBe("notfound");
  });

  it("preserves canonical BOOKS registry and fallback badge style", () => {
    expect(Object.keys(BOOKS)).toEqual([
      "FanDuel",
      "DraftKings",
      "BetMGM",
      "theScore",
      "BetOnline",
      "PointsBet",
      "Betano",
      "Kambi",
      "Bookmaker",
      "Polymarket",
      "Kalshi",
    ]);
    expect(BOOKS.FanDuel).toEqual({ a: "FD", c: "#2b8cff", t: "#fff" });
    expect(BOOKS.DraftKings).toEqual({ a: "DK", c: "#3ecf4e", t: "#0b0b0d" });
    expect(getBookStyle("CaesarBook")).toEqual({ a: "CAE", c: "#555", t: "#fff" });
    expect(badge("FanDuel")).toContain(">FD<");
  });

  it("renders strictly inline SVG pixel portraits and zero external images", () => {
    expect(FILTERS.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < 8; i++) {
      const svg = headshot(i);
      expect(svg).toContain("<svg");
      expect(svg).toContain('shape-rendering="crispEdges"');
      expect(svg).not.toContain("https://");
      expect(svg).not.toContain("<image");
      expect(svg).not.toContain("tmdb");
    }
    const filmHero = renderHeroVisual("The Odyssey", false, 0);
    expect(filmHero).toContain("phbg");
  });

  it("computes timezone-safe countdowns and stale flags", () => {
    const refNow = new Date(2026, 11, 1, 12, 0, 0); // Dec 1, 2026 12:00 local
    expect(daysUntilCeremony("2027-01-10", refNow)).toBe(40);
    expect(formatLiveHubCountdown("2027-01-10", refNow)).toContain("T-40d ·");
    expect(formatLiveHubCountdown("2027-03-14", refNow)).toBe("T-103d");

    const nowUtc = new Date("2026-12-02T18:00:00Z");
    expect(formatSmartAge("2026-12-02T14:00:00Z", nowUtc)).toBe("4h ago");
    expect(isSnapshotStale("2026-12-02T14:00:00Z", 30, nowUtc)).toBe(false);
    expect(isSnapshotStale("2026-11-30T10:00:00Z", 30, nowUtc)).toBe(true);
  });

  it("renders Terminal tables in % and American modes while keeping 24h in percentage points", () => {
    const boardRaw = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../public/data/critics-choice/board.json"),
        "utf8"
      )
    );
    const board = BoardSnapshotSchema.parse(boardRaw);

    const pctHtml = renderTerminalTablesHtml(board, "pct");
    const amHtml = renderTerminalTablesHtml(board, "american");

    // Exact colgroup widths
    expect(pctHtml).toContain('<col style="width:32px">');
    expect(pctHtml).toContain('<col style="width:125px">');

    // % mode displays integer % while American mode displays +205 / +180
    expect(pctHtml).toContain("39%");
    expect(amHtml).toContain("+205");

    // 24h delta stays in percentage points in BOTH modes
    expect(pctHtml).toContain("▲ +3.2%");
    expect(amHtml).toContain("▲ +3.2%");

    // Missing Kalshi / books render graceful muted dash
    expect(pctHtml).toContain("—");
    expect(amHtml).toContain("—");
  });

  it("hides empty sportsbook columns in pre-sportsbook mode, keeps prob visible on mobile, and formats sub-1% odds", () => {
    const preBookBoard: BoardSnapshot = {
      version: "5.2",
      showSlug: "oscars",
      showName: "99th Oscars",
      showShortName: "Oscars",
      ceremonyDate: "2027-03-14",
      generatedAt: "2026-12-07T18:00:00Z",
      staleAfterHours: 30,
      movers: [],
      outliers: [],
      categories: [
        {
          slug: "best-picture",
          name: "Best Picture",
          shortName: "Best Picture",
          sub: "the big one",
          contenders: [
            {
              id: 1,
              slug: "frontrunner",
              name: "Frontrunner",
              sub: "",
              pic: false,
              pct: 28.4,
              chg: 1.2,
              kalshi: 27.0,
              poly: 28.4,
              best: null,
              second: null,
              allBooks: [],
            },
            {
              id: 2,
              slug: "longshot",
              name: "Longshot Indie",
              sub: "",
              pic: false,
              pct: 0.4,
              chg: -0.2,
              kalshi: 0.5,
              poly: 0.4,
              best: null,
              second: null,
              allBooks: [],
            },
          ],
        },
      ],
    };

    expect(hasAnyBooks(preBookBoard)).toBe(false);
    expect(collectBoardBooks(preBookBoard)).toEqual([]);

    const html = renderTerminalTablesHtml(preBookBoard, "pct");
    expect(html).not.toContain(">best<");
    expect(html).not.toContain(">2nd<");
    expect(html).toContain('<th class="num">prob</th>');
    expect(html).toContain('<td class="num td-prob">28%</td>');
    expect(html).toContain('<td class="num td-prob">0.4%</td>');
    // Frontrunner has Poly 28.4 vs Kalshi 27.0 (diff >= 1.0) -> Poly highlighted, Kalshi plain
    expect(html).toContain('<td class="hideM num">27%</td>');
    expect(html).toContain('<td class="hideM num"><span class="odd-hi">28%</span></td>');
    // Longshot has Poly 0.4 vs Kalshi 0.5 (diff < 1.0) -> neither highlighted
    expect(html).toContain('<td class="hideM num">0.5%</td>');
    expect(html).toContain('<td class="hideM num">0.4%</td>');
  });

  it("injects show-specific OpenGraph metadata safely into emitted route HTML", async () => {
    const { buildShowBoardSeo, buildShowNominationsSeo, injectRouteSeoIntoHtml } = await import("../src/lib/seo.js");
    const baseHtml = fs.readFileSync(path.resolve(__dirname, "../index.html"), "utf8");
    const boardRaw = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../public/data/oscars/board.json"),
        "utf8"
      )
    );
    const board = BoardSnapshotSchema.parse(boardRaw);

    const seo = buildShowBoardSeo("oscars", board, null, false);
    const injected = injectRouteSeoIntoHtml(baseHtml, seo);

    expect(injected).toContain("<title>99th Oscars Odds · awardsodds.com</title>");
    expect(injected).toContain('property="og:title" content="🏆 99th Oscars — Market vs Sportsbook Odds"');
    expect(injected).toContain("Best Picture: The Odyssey 35%");
    expect(injected).toContain("Top outlier: Dune: Part Three +350 @ FanDuel (7.1% off poly)");
    expect(injected).toContain('property="og:url" content="https://awardsodds.com/oscars"');

    const nomSeo = buildShowNominationsSeo("oscars", null, null);
    expect(nomSeo.url).toBe("https://awardsodds.com/oscars/nominations");
    expect(nomSeo.title).toContain("Nominations & Slate Builder");
  });
});
