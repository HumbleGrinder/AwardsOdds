import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  BoardSnapshotSchema,
  NominationsSnapshotSchema,
  OverrideShowSchema,
  roundTo,
  type BoardSnapshot,
  type NominationsSnapshot,
} from "@awardsodds/shared";
import { REPO_ROOT } from "./db.js";
import {
  compileAllSnapshots,
  fetchRawShowsFromPostgres,
  overridesToRawInputs,
  writeCompiledSnapshotsToDisk,
} from "./publish.js";

export interface GateOptions {
  minProbDelta?: number; // Default 1.0 percentage point
  maxAgeHours?: number;  // Default 6.0 hours heartbeat
  force?: boolean;
  nowMs?: number;
}

export interface PublishGateDecision {
  shouldPublish: boolean;
  reason: string;
  maxProbDelta: number;
  bookChanges: number;
  structureChanged: boolean;
  oldestAgeHours: number;
}

function serializeBookMap(allBooks: BoardSnapshot["categories"][number]["contenders"][number]["allBooks"]): string {
  if (!allBooks || allBooks.length === 0) return "";
  return [...allBooks]
    .sort((a, b) => a.book.localeCompare(b.book))
    .map((b) => `${b.book}:${b.oddsNum}`)
    .join("|");
}

/**
 * Pure delta-gate evaluator preventing noisy GitHub Actions deploys when lines haven't moved.
 * Triggers publish if ANY of the following hold:
 * 1. `force === true`
 * 2. Show/category/contender structure changed (or no previous board exists)
 * 3. Any contender's market probability (`pct`, `poly`, or `kalshi`) moved >= `minProbDelta` (default 1.0%)
 * 4. Any active sportsbook quote (`book:oddsNum`) changed (e.g. daily Ontario FD/DK bot scrape)
 * 5. Oldest published board snapshot is >= `maxAgeHours` old (default 6h heartbeat)
 */
export function evaluatePublishGate(
  prevBoards: Record<string, BoardSnapshot>,
  nextBoards: Record<string, BoardSnapshot>,
  opts: GateOptions = {}
): PublishGateDecision {
  const minProbDelta = opts.minProbDelta ?? 1.0;
  const maxAgeHours = opts.maxAgeHours ?? 6.0;
  const nowMs = opts.nowMs ?? Date.now();

  if (opts.force) {
    return {
      shouldPublish: true,
      reason: "forced (--force)",
      maxProbDelta: 0,
      bookChanges: 0,
      structureChanged: false,
      oldestAgeHours: 0,
    };
  }

  const prevSlugs = Object.keys(prevBoards).sort();
  const nextSlugs = Object.keys(nextBoards).sort();

  if (prevSlugs.length !== nextSlugs.length || prevSlugs.join(",") !== nextSlugs.join(",")) {
    return {
      shouldPublish: true,
      reason: "show roster changed (initial or new live show)",
      maxProbDelta: 0,
      bookChanges: 0,
      structureChanged: true,
      oldestAgeHours: 0,
    };
  }

  let maxProbDelta = 0;
  let bookChanges = 0;
  let structureChanged = false;
  let oldestAgeHours = 0;

  for (const slug of nextSlugs) {
    const prevBoard = prevBoards[slug]!;
    const nextBoard = nextBoards[slug]!;

    const genMs = Date.parse(prevBoard.generatedAt);
    if (Number.isFinite(genMs)) {
      const ageH = Math.max(0, (nowMs - genMs) / (3600 * 1000));
      if (ageH > oldestAgeHours) oldestAgeHours = ageH;
    } else {
      oldestAgeHours = Number.POSITIVE_INFINITY;
    }

    if (prevBoard.categories.length !== nextBoard.categories.length) {
      structureChanged = true;
      continue;
    }

    const prevCatMap = new Map(prevBoard.categories.map((c) => [c.slug, c]));
    for (const nextCat of nextBoard.categories) {
      const prevCat = prevCatMap.get(nextCat.slug);
      if (!prevCat || prevCat.contenders.length !== nextCat.contenders.length) {
        structureChanged = true;
        continue;
      }

      const prevContenderMap = new Map(prevCat.contenders.map((c) => [c.slug, c]));
      for (const nc of nextCat.contenders) {
        const pc = prevContenderMap.get(nc.slug);
        if (!pc) {
          structureChanged = true;
          continue;
        }

        const deltas = [
          Math.abs(nc.pct - pc.pct),
          nc.poly !== null && pc.poly !== null ? Math.abs(nc.poly - pc.poly) : 0,
          nc.kalshi !== null && pc.kalshi !== null ? Math.abs(nc.kalshi - pc.kalshi) : 0,
        ];
        if ((nc.poly === null) !== (pc.poly === null) || (nc.kalshi === null) !== (pc.kalshi === null)) {
          structureChanged = true;
        }

        for (const d of deltas) {
          if (d > maxProbDelta) maxProbDelta = d;
        }

        const prevBooksSig = serializeBookMap(pc.allBooks ?? ([pc.best, pc.second].filter(Boolean) as NonNullable<typeof pc.allBooks>));
        const nextBooksSig = serializeBookMap(nc.allBooks ?? ([nc.best, nc.second].filter(Boolean) as NonNullable<typeof nc.allBooks>));
        if (prevBooksSig !== nextBooksSig) {
          bookChanges++;
        }
      }
    }
  }

  maxProbDelta = roundTo(maxProbDelta, 2);
  oldestAgeHours = Number.isFinite(oldestAgeHours) ? roundTo(oldestAgeHours, 2) : 999;

  if (structureChanged) {
    return {
      shouldPublish: true,
      reason: "category/contender roster updated",
      maxProbDelta,
      bookChanges,
      structureChanged,
      oldestAgeHours,
    };
  }

  if (bookChanges > 0) {
    return {
      shouldPublish: true,
      reason: `${bookChanges} sportsbook quote update(s)`,
      maxProbDelta,
      bookChanges,
      structureChanged,
      oldestAgeHours,
    };
  }

  if (maxProbDelta >= minProbDelta) {
    return {
      shouldPublish: true,
      reason: `max market move Δ=${maxProbDelta.toFixed(1)}% >= ${minProbDelta.toFixed(1)}%`,
      maxProbDelta,
      bookChanges,
      structureChanged,
      oldestAgeHours,
    };
  }

  if (oldestAgeHours >= maxAgeHours) {
    return {
      shouldPublish: true,
      reason: `heartbeat refresh (age ${oldestAgeHours.toFixed(1)}h >= ${maxAgeHours}h)`,
      maxProbDelta,
      bookChanges,
      structureChanged,
      oldestAgeHours,
    };
  }

  return {
    shouldPublish: false,
    reason: `below threshold (max Δ=${maxProbDelta.toFixed(2)}% < ${minProbDelta}%, 0 book changes, age=${oldestAgeHours.toFixed(1)}h < ${maxAgeHours}h)`,
    maxProbDelta,
    bookChanges,
    structureChanged,
    oldestAgeHours,
  };
}

function loadPreviousBoardsFromDisk(dataDir: string): Record<string, BoardSnapshot> {
  const out: Record<string, BoardSnapshot> = {};
  if (!fs.existsSync(dataDir)) return out;

  for (const entry of fs.readdirSync(dataDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const boardPath = path.join(dataDir, entry.name, "board.json");
    if (!fs.existsSync(boardPath)) continue;
    try {
      const parsed = BoardSnapshotSchema.parse(JSON.parse(fs.readFileSync(boardPath, "utf8")));
      out[entry.name] = parsed;
    } catch {
      // Treat invalid/corrupt previous file as missing so next compile overwrites cleanly
    }
  }
  return out;
}

function loadPreviousNominationsFromDisk(dataDir: string): Record<string, NominationsSnapshot> {
  const out: Record<string, NominationsSnapshot> = {};
  if (!fs.existsSync(dataDir)) return out;

  for (const entry of fs.readdirSync(dataDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const nomPath = path.join(dataDir, entry.name, "nominations.json");
    if (!fs.existsSync(nomPath)) continue;
    try {
      const parsed = NominationsSnapshotSchema.parse(JSON.parse(fs.readFileSync(nomPath, "utf8")));
      out[entry.name] = parsed;
    } catch {
      // Ignore corrupt file so next compile overwrites cleanly
    }
  }
  return out;
}

function checkNominationsDelta(
  prevNoms: Record<string, NominationsSnapshot>,
  nextNoms: Record<string, NominationsSnapshot>,
  minProbDelta: number
): string | null {
  const prevSlugs = Object.keys(prevNoms).sort();
  const nextSlugs = Object.keys(nextNoms).sort();
  if (prevSlugs.join(",") !== nextSlugs.join(",")) {
    return "nominations roster changed";
  }

  let maxDelta = 0;
  for (const slug of nextSlugs) {
    const pn = prevNoms[slug]!;
    const nn = nextNoms[slug]!;
    if (pn.categories.length !== nn.categories.length) {
      return "nominations category count changed";
    }
    const prevCatMap = new Map(pn.categories.map((c) => [c.slug, c]));
    for (const nc of nn.categories) {
      const pc = prevCatMap.get(nc.slug);
      if (!pc || pc.contenders.length !== nc.contenders.length) {
        return `nominations contender roster updated (${nc.slug})`;
      }
      const prevMap = new Map(pc.contenders.map((c) => [c.slug, c]));
      for (const c of nc.contenders) {
        const old = prevMap.get(c.slug);
        if (!old) return `nominations contender added (${c.slug})`;
        const d1 = Math.abs(c.pct - old.pct);
        const d2 = c.poly !== null && old.poly !== null ? Math.abs(c.poly - old.poly) : 0;
        const d3 = c.kalshi !== null && old.kalshi !== null ? Math.abs(c.kalshi - old.kalshi) : 0;
        maxDelta = Math.max(maxDelta, d1, d2, d3);
      }
    }
  }

  if (maxDelta >= minProbDelta) {
    return `nominations max Δ=${roundTo(maxDelta, 1).toFixed(1)}% >= ${minProbDelta.toFixed(1)}%`;
  }
  return null;
}

function getNumFlag(args: string[], flag: string, fallback: number): number {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    const val = parseFloat(args[idx + 1]!);
    if (Number.isFinite(val) && val >= 0) return val;
  }
  return fallback;
}

function runGit(gitArgs: string[]): string {
  return execFileSync("git", gitArgs, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const shouldPush = args.includes("--push");
  const shouldDispatch = args.includes("--dispatch");
  const allowMain = args.includes("--allow-main") || process.env.ALLOW_MAIN_PUSH === "1";
  const fromOverrides = args.includes("--from-overrides");
  const minProbDelta = getNumFlag(args, "--min-delta", 1.0);
  const maxAgeHours = getNumFlag(args, "--max-age-hours", 6.0);

  const dataDir = path.join(REPO_ROOT, "apps/web/public/data");
  const prevBoards = loadPreviousBoardsFromDisk(dataDir);
  const prevNoms = loadPreviousNominationsFromDisk(dataDir);

  const rawShows = fromOverrides
    ? overridesToRawInputs(
        fs
          .readdirSync(path.join(REPO_ROOT, "publisher/overrides"))
          .filter((f) => f.endsWith(".json"))
          .sort()
          .map((f) =>
            OverrideShowSchema.parse(
              JSON.parse(
                fs.readFileSync(path.join(REPO_ROOT, "publisher/overrides", f), "utf8")
              )
            )
          )
      )
    : await fetchRawShowsFromPostgres();

  const compiled = compileAllSnapshots(rawShows);
  const decision = evaluatePublishGate(prevBoards, compiled.boards, {
    minProbDelta,
    maxAgeHours,
    force,
  });

  const nomReason = !decision.shouldPublish
    ? checkNominationsDelta(prevNoms, compiled.nominations, minProbDelta)
    : null;

  if (!decision.shouldPublish && !nomReason) {
    console.log(`[pi:sync] SKIPPED — ${decision.reason}`);
    return;
  }

  const finalReason = decision.shouldPublish ? decision.reason : nomReason!;
  console.log(`[pi:sync] PUBLISHING — ${finalReason}`);
  writeCompiledSnapshotsToDisk(compiled, dataDir);

  if (shouldPush) {
    const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]);
    if (branch === "main" && !allowMain) {
      throw new Error(
        "Safety guard: refusing to push to 'main' without --allow-main (or ALLOW_MAIN_PUSH=1 after cutover)."
      );
    }

    runGit(["add", "apps/web/public/data"]);
    const stagedDiff = runGit(["status", "--porcelain", "apps/web/public/data"]);
    if (!stagedDiff) {
      console.log("[pi:sync] No file diff in apps/web/public/data; skipping commit/push.");
    } else {
      runGit(["commit", "-m", `chore(data): sync snapshots [${decision.reason}]`]);
      runGit(["push", "origin", branch]);
      console.log(`[pi:sync] Committed and pushed apps/web/public/data to origin/${branch}.`);
    }
  }

  if (shouldDispatch) {
    const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]);
    execFileSync("gh", ["workflow", "run", "deploy.yml", "--ref", branch], {
      cwd: REPO_ROOT,
      stdio: "inherit",
    });
    console.log(`[pi:sync] Triggered deploy.yml workflow_dispatch on ref '${branch}'.`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[pi:sync] Error:", err);
    process.exit(1);
  });
}
