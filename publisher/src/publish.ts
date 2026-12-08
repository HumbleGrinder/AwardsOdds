import fs from "node:fs";
import path from "node:path";
import {
  BoardSnapshotSchema,
  CategoryHistorySchema,
  compute24hChange,
  computeHeadlinePct,
  computeOutliers,
  NominationsSnapshotSchema,
  OverrideShowSchema,
  rankBookOffers,
  rankMovers,
  roundTo,
  ShowsIndexSchema,
  type BoardSnapshot,
  type CategoryBoard,
  type CategoryHistory,
  type ContenderItem,
  type MoverCandidateInput,
  type NominationsSnapshot,
  type OutlierCandidateInput,
  type OverrideShow,
  type ShowSummary,
  type ShowsIndex,
} from "@awardsodds/shared";
import { createDbClient, REPO_ROOT } from "./db.js";
import {
  DEFAULT_WEB_PUBLIC_DIR,
  loadMediaManifest,
  resolveVerifiedContenderMedia,
  type MediaManifest,
} from "./media-manifest.js";

export interface CompiledSnapshots {
  showsIndex: ShowsIndex;
  boards: Record<string, BoardSnapshot>;
  nominations: Record<string, NominationsSnapshot>;
  histories: Record<string, Record<string, CategoryHistory>>;
}

export interface RawShowDataInput {
  id: number;
  slug: string;
  name: string;
  shortName: string;
  subtitle: string;
  ceremonyDate: string;
  status: "live" | "upcoming" | "archived";
  sortOrder: number;
  staleAfterHours: number;
  catalysts: Array<{ date: string; label: string }>;
  categories: Array<{
    id: number;
    slug: string;
    name: string;
    shortName: string;
    subtitle: string;
    sortOrder: number;
    isPersonCat: boolean;
    contenders: Array<{
      id: number;
      slug: string;
      name: string;
      filmSub: string;
      hasPic: boolean;
      imageUrl?: string | null;
      backdropUrl?: string | null;
      marketSnapshots: Array<{
        source: "polymarket" | "kalshi";
        probPct: number;
        capturedAt: string;
      }>;
      bookQuotes: Array<{
        book: string;
        oddsAmerican: number;
        isActive: boolean;
        capturedAt: string;
      }>;
    }>;
  }>;
}

function writeJsonAtomic(targetPath: string, payload: unknown): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, targetPath);
}

function findNearest24hSnapshot(
  snaps: Array<{ probPct: number; ts: number }>,
  target24hMs: number,
  minWindow24hMs: number,
  maxWindow24hMs: number
): number | null {
  let prev24h: number | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const snap of snaps) {
    if (snap.ts >= minWindow24hMs && snap.ts <= maxWindow24hMs) {
      const dist = Math.abs(snap.ts - target24hMs);
      if (dist < bestDist) {
        bestDist = dist;
        prev24h = snap.probPct;
      }
    }
  }
  return prev24h;
}

/**
 * Hybrid timeline for CategoryHistory:
 * - Older than 48h before `refMs`: 1 point per UTC day (`YYYY-MM-DD`, keeping latest of that day)
 * - Within last 48h (`ts >= cutoff48hMs`): preserve exact ISO timestamps (`YYYY-MM-DDTHH:MM:SSZ`)
 *   so 1–3 day live boards display full 30-min intraday resolution.
 */
function buildHybridSeries(
  snaps: Array<{ probPct: number; ts: number }>,
  cutoff48hMs: number
): Array<[string, number]> {
  const olderByDay = new Map<string, { ts: number; val: number }>();
  const recentByTs = new Map<number, number>();

  for (const s of snaps) {
    const val = roundTo(s.probPct, 2);
    if (s.ts >= cutoff48hMs) {
      recentByTs.set(s.ts, val);
    } else {
      const day = new Date(s.ts).toISOString().slice(0, 10);
      const existing = olderByDay.get(day);
      if (!existing || s.ts >= existing.ts) {
        olderByDay.set(day, { ts: s.ts, val });
      }
    }
  }

  const points: Array<{ sortTs: number; label: string; val: number }> = [];
  for (const [day, entry] of olderByDay.entries()) {
    points.push({ sortTs: entry.ts, label: day, val: entry.val });
  }
  for (const [ts, val] of recentByTs.entries()) {
    const iso = new Date(ts).toISOString().replace(/\.\d{3}Z$/, "Z");
    points.push({ sortTs: ts, label: iso, val });
  }

  points.sort((a, b) => a.sortTs - b.sortTs);
  return points.map((p) => [p.label, p.val]);
}

/**
 * Pure snapshot compiler used by both PostgreSQL `publish:data` and override compilation.
 * Applies all Section 4 math/ranking rules and validates every output via Zod.
 */
export function compileAllSnapshots(
  rawShows: RawShowDataInput[],
  refDate: Date = new Date(),
  mediaOpts?: { manifest?: MediaManifest; publicDir?: string }
): CompiledSnapshots {
  const refMs = refDate.getTime();
  const generatedAt = refDate.toISOString();
  const mediaManifest = mediaOpts?.manifest ?? loadMediaManifest();
  const publicDir = mediaOpts?.publicDir ?? DEFAULT_WEB_PUBLIC_DIR;
  const target24hMs = refMs - 24 * 3600 * 1000;
  const minWindow24hMs = refMs - 36 * 3600 * 1000;
  const maxWindow24hMs = refMs - 18 * 3600 * 1000;
  const cutoff48hMs = refMs - 48 * 3600 * 1000;

  const showSummaries: ShowSummary[] = [];
  const boards: Record<string, BoardSnapshot> = {};
  const nominations: Record<string, NominationsSnapshot> = {};
  const histories: Record<string, Record<string, CategoryHistory>> = {};

  const orderedShows = [...rawShows].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.ceremonyDate.localeCompare(b.ceremonyDate);
  });

  for (const show of orderedShows) {
    const orderedCategories = [...show.categories].sort((a, b) => a.sortOrder - b.sortOrder);
    const categoryBoards: CategoryBoard[] = [];
    const moverCandidates: MoverCandidateInput[] = [];
    const outlierCandidates: OutlierCandidateInput[] = [];
    const showHistories: Record<string, CategoryHistory> = {};
    let latestCaptureMs = 0;

    for (const cat of orderedCategories) {
      const contenderItems: ContenderItem[] = [];
      const historySeries: CategoryHistory["series"] = {};

      for (const contender of cat.contenders) {
        const polySnaps = contender.marketSnapshots
          .filter((s) => s.source === "polymarket")
          .map((s) => ({ ...s, ts: Date.parse(s.capturedAt) }))
          .filter((s) => Number.isFinite(s.ts))
          .sort((a, b) => a.ts - b.ts);

        const kalshiSnaps = contender.marketSnapshots
          .filter((s) => s.source === "kalshi")
          .map((s) => ({ ...s, ts: Date.parse(s.capturedAt) }))
          .filter((s) => Number.isFinite(s.ts))
          .sort((a, b) => a.ts - b.ts);

        const latestPoly = polySnaps.length > 0 ? polySnaps[polySnaps.length - 1]! : null;
        const latestKalshi = kalshiSnaps.length > 0 ? kalshiSnaps[kalshiSnaps.length - 1]! : null;

        const prev24hPoly = findNearest24hSnapshot(
          polySnaps,
          target24hMs,
          minWindow24hMs,
          maxWindow24hMs
        );
        const prev24hKalshi = findNearest24hSnapshot(
          kalshiSnaps,
          target24hMs,
          minWindow24hMs,
          maxWindow24hMs
        );

        const polyPct = latestPoly ? roundTo(latestPoly.probPct, 2) : null;
        const kalshiPct = latestKalshi ? roundTo(latestKalshi.probPct, 2) : null;
        const pct = computeHeadlinePct(polyPct, kalshiPct);
        // Prefer Polymarket 24h change, falling back to Kalshi when Polymarket is absent
        const chg =
          polyPct !== null
            ? compute24hChange(polyPct, prev24hPoly)
            : compute24hChange(kalshiPct, prev24hKalshi);

        const { best, second, allBooks } = rankBookOffers(
          contender.bookQuotes.map((q) => ({
            book: q.book,
            oddsAmerican: q.oddsAmerican,
            isActive: q.isActive,
            capturedAt: q.capturedAt,
          })),
          refMs,
          48
        );

        if (polyPct === null && kalshiPct === null && allBooks.length === 0) {
          continue;
        }

        if (latestPoly && latestPoly.ts > latestCaptureMs) latestCaptureMs = latestPoly.ts;
        if (latestKalshi && latestKalshi.ts > latestCaptureMs) latestCaptureMs = latestKalshi.ts;

        for (const q of contender.bookQuotes) {
          const qTs = Date.parse(q.capturedAt);
          if (q.isActive && Number.isFinite(qTs) && qTs > latestCaptureMs) {
            latestCaptureMs = qTs;
          }
        }

        const media = resolveVerifiedContenderMedia(
          contender.slug,
          contender.hasPic,
          contender.imageUrl,
          contender.backdropUrl,
          mediaManifest,
          publicDir
        );

        contenderItems.push({
          id: contender.id,
          slug: contender.slug,
          name: contender.name,
          sub: contender.filmSub,
          pic: contender.hasPic,
          ...(media.img ? { img: media.img } : {}),
          ...(media.backdrop ? { backdrop: media.backdrop } : {}),
          pct,
          chg,
          kalshi: kalshiPct,
          poly: polyPct,
          best,
          second,
          allBooks,
        });

        moverCandidates.push({
          contenderId: contender.id,
          name: contender.name,
          cat: cat.shortName,
          catSlug: cat.slug,
          chg,
          pct,
        });

        outlierCandidates.push({
          contenderId: contender.id,
          name: contender.name,
          cat: cat.shortName,
          catSlug: cat.slug,
          pic: contender.hasPic,
          ...(media.img ? { img: media.img } : {}),
          poly: polyPct,
          bestBook: best,
        });

        historySeries[contender.slug] = {
          contenderId: contender.id,
          name: contender.name,
          polymarket: buildHybridSeries(polySnaps, cutoff48hMs),
          kalshi: buildHybridSeries(kalshiSnaps, cutoff48hMs),
        };
      }

      if (contenderItems.length === 0) {
        continue;
      }

      // Sort contenders descending by headline pct, then poly, then name
      contenderItems.sort((a, b) => {
        if (b.pct !== a.pct) return b.pct - a.pct;
        if ((b.poly ?? 0) !== (a.poly ?? 0)) return (b.poly ?? 0) - (a.poly ?? 0);
        return a.name.localeCompare(b.name);
      });

      categoryBoards.push({
        slug: cat.slug,
        name: cat.name,
        shortName: cat.shortName,
        sub: cat.subtitle,
        contenders: contenderItems,
      });

      const catHistory: CategoryHistory = CategoryHistorySchema.parse({
        showSlug: show.slug,
        categorySlug: cat.slug,
        generatedAt,
        catalysts: show.catalysts,
        series: historySeries,
      });
      showHistories[cat.slug] = catHistory;
    }

    const movers = rankMovers(moverCandidates, 10);
    const outliers = computeOutliers(outlierCandidates, 6);
    const boardGeneratedAt =
      latestCaptureMs > 0 ? new Date(latestCaptureMs).toISOString() : generatedAt;

    const isNominationsShow = show.slug.endsWith("-nominations");
    if (isNominationsShow) {
      const parentSlug = show.slug.replace(/-nominations$/, "");
      if (show.status !== "upcoming" && categoryBoards.length > 0) {
        const parentShow = orderedShows.find((s) => s.slug === parentSlug);
        nominations[parentSlug] = NominationsSnapshotSchema.parse({
          version: "5.2",
          showSlug: parentSlug,
          showName: parentShow?.name ?? show.name,
          showShortName: parentShow?.shortName ?? show.shortName,
          nominationDate: show.ceremonyDate,
          generatedAt: boardGeneratedAt,
          staleAfterHours: show.staleAfterHours,
          historySlug: show.slug,
          categories: categoryBoards.map((cat) => ({
            ...cat,
            slotLimit: cat.slug === "best-picture" ? 10 : 5,
          })),
        });
        histories[show.slug] = showHistories;
      }
      continue;
    }

    if (show.status !== "upcoming" && categoryBoards.length > 0) {
      const board: BoardSnapshot = BoardSnapshotSchema.parse({
        version: "5.2",
        showSlug: show.slug,
        showName: show.name,
        showShortName: show.shortName,
        ceremonyDate: show.ceremonyDate,
        generatedAt: boardGeneratedAt,
        staleAfterHours: show.staleAfterHours,
        movers,
        categories: categoryBoards,
        outliers,
      });
      boards[show.slug] = board;
      histories[show.slug] = showHistories;
    }

    const bestPicCat =
      categoryBoards.find((c) => c.slug === "best-picture") ?? categoryBoards[0] ?? null;
    const headlineLeader = bestPicCat?.contenders[0] ?? null;
    const topOut = outliers[0] ?? null;

    showSummaries.push({
      slug: show.slug,
      name: show.name,
      shortName: show.shortName,
      subtitle: show.subtitle,
      ceremonyDate: show.ceremonyDate,
      status: show.status,
      categoryCount: categoryBoards.length,
      generatedAt: show.status === "upcoming" ? null : boardGeneratedAt,
      headline:
        show.status === "upcoming" || !bestPicCat || !headlineLeader
          ? null
          : {
              category: bestPicCat.name,
              leader: headlineLeader.name,
              pct: roundTo(headlineLeader.pct, 2),
            },
      topOutlier:
        show.status === "upcoming" || !topOut
          ? null
          : {
              name: topOut.name,
              book: topOut.book,
              odds: topOut.odds,
              off: topOut.off,
            },
    });
  }

  for (const summary of showSummaries) {
    if (nominations[summary.slug]) {
      summary.hasNominations = true;
    }
  }

  const showsIndex: ShowsIndex = ShowsIndexSchema.parse({
    version: "5.2",
    generatedAt,
    shows: showSummaries,
  });

  return { showsIndex, boards, nominations, histories };
}

/**
 * Convert OverrideShow JSON files directly into RawShowDataInput (useful for tests & offline build).
 */
export function overridesToRawInputs(
  overrides: OverrideShow[],
  refDate: Date = new Date()
): RawShowDataInput[] {
  const nowIso = refDate.toISOString();
  const prev24hIso = new Date(refDate.getTime() - 24 * 3600 * 1000).toISOString();
  let nextShowId = 1;
  let nextCatId = 1;
  let nextContenderId = 1;

  return overrides.map((ov) => {
    const parsed = OverrideShowSchema.parse(ov);
    const showId = nextShowId++;
    return {
      id: showId,
      slug: parsed.slug,
      name: parsed.name,
      shortName: parsed.shortName,
      subtitle: parsed.subtitle,
      ceremonyDate: parsed.ceremonyDate,
      status: parsed.status,
      sortOrder: parsed.sortOrder,
      staleAfterHours: parsed.staleAfterHours,
      catalysts: parsed.catalysts.map((c) => ({
        date: c.eventDate,
        label: c.label,
      })),
      categories: parsed.categories.map((cat) => {
        const catId = nextCatId++;
        return {
          id: catId,
          slug: cat.slug,
          name: cat.name,
          shortName: cat.shortName,
          subtitle: cat.subtitle,
          sortOrder: cat.sortOrder,
          isPersonCat: cat.isPersonCat,
          contenders: cat.contenders.map((c) => {
            const contenderId = nextContenderId++;
            const marketSnapshots: RawShowDataInput["categories"][number]["contenders"][number]["marketSnapshots"] =
              [];

            for (const [d, p] of c.polyHistory ?? []) {
              marketSnapshots.push({
                source: "polymarket",
                probPct: p,
                capturedAt: d.includes("T") ? d : `${d}T12:00:00Z`,
              });
            }
            for (const [d, p] of c.kalshiHistory ?? []) {
              marketSnapshots.push({
                source: "kalshi",
                probPct: p,
                capturedAt: d.includes("T") ? d : `${d}T12:00:00Z`,
              });
            }
            if (c.polyPrev24hPct !== undefined && c.polyPrev24hPct !== null) {
              marketSnapshots.push({
                source: "polymarket",
                probPct: c.polyPrev24hPct,
                capturedAt: prev24hIso,
              });
            }
            if (c.polyPct !== null) {
              marketSnapshots.push({
                source: "polymarket",
                probPct: c.polyPct,
                capturedAt: nowIso,
              });
            }
            if (c.kalshiPct !== undefined && c.kalshiPct !== null) {
              marketSnapshots.push({
                source: "kalshi",
                probPct: c.kalshiPct,
                capturedAt: nowIso,
              });
            }

            return {
              id: contenderId,
              slug: c.slug,
              name: c.name,
              filmSub: c.filmSub,
              hasPic: cat.isPersonCat,
              marketSnapshots,
              bookQuotes: c.books.map((b) => ({
                book: b.book,
                oddsAmerican: b.oddsAmerican,
                isActive: true,
                capturedAt: nowIso,
              })),
            };
          }),
        };
      }),
    };
  });
}

export function writeCompiledSnapshotsToDisk(
  compiled: CompiledSnapshots,
  outDir: string = path.join(REPO_ROOT, "apps/web/public/data")
): void {
  writeJsonAtomic(path.join(outDir, "shows.json"), compiled.showsIndex);

  for (const [showSlug, board] of Object.entries(compiled.boards)) {
    writeJsonAtomic(path.join(outDir, showSlug, "board.json"), board);
  }

  for (const [parentSlug, nomBoard] of Object.entries(compiled.nominations)) {
    writeJsonAtomic(path.join(outDir, parentSlug, "nominations.json"), nomBoard);
  }

  for (const [histSlug, catHistories] of Object.entries(compiled.histories)) {
    for (const [catSlug, hist] of Object.entries(catHistories)) {
      writeJsonAtomic(path.join(outDir, histSlug, "history", `${catSlug}.json`), hist);
    }
  }
}

export async function fetchRawShowsFromPostgres(): Promise<RawShowDataInput[]> {
  const sql = createDbClient();
  try {
    const shows = await sql<
      Array<{
        id: number;
        slug: string;
        name: string;
        short_name: string;
        subtitle: string | null;
        ceremony_date: string;
        status: "live" | "upcoming" | "archived";
        sort_order: number;
        stale_after_hours: number;
      }>
    >`
      SELECT id, slug, name, short_name, subtitle,
             ceremony_date::text AS ceremony_date,
             status, sort_order, stale_after_hours
      FROM award_shows
      ORDER BY sort_order ASC, ceremony_date ASC, id ASC
    `;

    const categories = await sql<
      Array<{
        id: number;
        show_id: number;
        slug: string;
        name: string;
        short_name: string;
        subtitle: string | null;
        sort_order: number;
        is_person_cat: boolean;
      }>
    >`
      SELECT id, show_id, slug, name, short_name, subtitle, sort_order, is_person_cat
      FROM categories
      WHERE is_active = TRUE
      ORDER BY sort_order ASC, id ASC
    `;

    let contenders: Array<{
      id: number;
      category_id: number;
      slug: string;
      name: string;
      film_sub: string | null;
      has_pic: boolean;
      image_url: string | null;
      backdrop_url: string | null;
    }>;
    try {
      contenders = await sql`
        SELECT id, category_id, slug, name, film_sub, has_pic, image_url, backdrop_url
        FROM contenders
        WHERE is_active = TRUE
        ORDER BY id ASC
      `;
    } catch {
      const legacy = await sql<
        Array<{
          id: number;
          category_id: number;
          slug: string;
          name: string;
          film_sub: string | null;
          has_pic: boolean;
        }>
      >`
        SELECT id, category_id, slug, name, film_sub, has_pic
        FROM contenders
        WHERE is_active = TRUE
        ORDER BY id ASC
      `;
      contenders = legacy.map((c) => ({ ...c, image_url: null, backdrop_url: null }));
    }

    const catalysts = await sql<
      Array<{
        show_id: number;
        event_date: string;
        label: string;
      }>
    >`
      SELECT show_id, event_date::text AS event_date, label
      FROM catalysts
      WHERE is_active = TRUE
      ORDER BY event_date ASC, id ASC
    `;

    const marketSnaps = await sql<
      Array<{
        contender_id: number;
        source: "polymarket" | "kalshi";
        prob_pct: string;
        captured_at: Date;
      }>
    >`
      WITH recent AS (
        SELECT contender_id, source, prob_pct::text AS prob_pct, captured_at
        FROM market_snapshots
        WHERE captured_at >= NOW() - INTERVAL '48 hours'
      ),
      daily AS (
        SELECT DISTINCT ON (contender_id, source, (captured_at AT TIME ZONE 'UTC')::date)
               contender_id, source, prob_pct::text AS prob_pct, captured_at
        FROM market_snapshots
        WHERE captured_at >= NOW() - INTERVAL '180 days'
          AND captured_at < NOW() - INTERVAL '48 hours'
        ORDER BY contender_id, source, (captured_at AT TIME ZONE 'UTC')::date, captured_at DESC
      )
      SELECT contender_id, source, prob_pct, captured_at
      FROM (
        SELECT * FROM recent
        UNION ALL
        SELECT * FROM daily
      ) combined
      ORDER BY captured_at ASC
    `;

    const bookQuotes = await sql<
      Array<{
        contender_id: number;
        book: string;
        odds_american: number;
        is_active: boolean;
        captured_at: Date;
      }>
    >`
      SELECT contender_id, book, odds_american, is_active, captured_at
      FROM sportsbook_quotes
      WHERE is_active = TRUE AND captured_at >= NOW() - INTERVAL '7 days'
      ORDER BY captured_at ASC
    `;

    const snapsByContender = new Map<
      number,
      RawShowDataInput["categories"][number]["contenders"][number]["marketSnapshots"]
    >();
    for (const s of marketSnaps) {
      const arr = snapsByContender.get(s.contender_id) ?? [];
      arr.push({
        source: s.source,
        probPct: Number(s.prob_pct),
        capturedAt: s.captured_at.toISOString(),
      });
      snapsByContender.set(s.contender_id, arr);
    }

    const quotesByContender = new Map<
      number,
      RawShowDataInput["categories"][number]["contenders"][number]["bookQuotes"]
    >();
    for (const q of bookQuotes) {
      const arr = quotesByContender.get(q.contender_id) ?? [];
      arr.push({
        book: q.book,
        oddsAmerican: q.odds_american,
        isActive: q.is_active,
        capturedAt: q.captured_at.toISOString(),
      });
      quotesByContender.set(q.contender_id, arr);
    }

    const contendersByCat = new Map<
      number,
      RawShowDataInput["categories"][number]["contenders"]
    >();
    for (const c of contenders) {
      const arr = contendersByCat.get(c.category_id) ?? [];
      arr.push({
        id: c.id,
        slug: c.slug,
        name: c.name,
        filmSub: c.film_sub ?? "",
        hasPic: c.has_pic,
        imageUrl: c.image_url,
        backdropUrl: c.backdrop_url,
        marketSnapshots: snapsByContender.get(c.id) ?? [],
        bookQuotes: quotesByContender.get(c.id) ?? [],
      });
      contendersByCat.set(c.category_id, arr);
    }

    const catsByShow = new Map<number, RawShowDataInput["categories"]>();
    for (const cat of categories) {
      const arr = catsByShow.get(cat.show_id) ?? [];
      arr.push({
        id: cat.id,
        slug: cat.slug,
        name: cat.name,
        shortName: cat.short_name,
        subtitle: cat.subtitle ?? "",
        sortOrder: cat.sort_order,
        isPersonCat: cat.is_person_cat,
        contenders: contendersByCat.get(cat.id) ?? [],
      });
      catsByShow.set(cat.show_id, arr);
    }

    const catalystsByShow = new Map<number, RawShowDataInput["catalysts"]>();
    for (const m of catalysts) {
      const arr = catalystsByShow.get(m.show_id) ?? [];
      arr.push({ date: m.event_date, label: m.label });
      catalystsByShow.set(m.show_id, arr);
    }

    return shows.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      shortName: s.short_name,
      subtitle: s.subtitle ?? "",
      ceremonyDate: s.ceremony_date,
      status: s.status,
      sortOrder: s.sort_order,
      staleAfterHours: s.stale_after_hours,
      catalysts: catalystsByShow.get(s.id) ?? [],
      categories: catsByShow.get(s.id) ?? [],
    }));
  } finally {
    await sql.end();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const fromOverrides = args.includes("--from-overrides");
  const outDir = path.join(REPO_ROOT, "apps/web/public/data");

  let rawShows: RawShowDataInput[];
  if (fromOverrides) {
    const overridesDir = path.join(REPO_ROOT, "publisher/overrides");
    const files = fs
      .readdirSync(overridesDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    const parsedOverrides = files.map((f) =>
      OverrideShowSchema.parse(JSON.parse(fs.readFileSync(path.join(overridesDir, f), "utf8")))
    );
    rawShows = overridesToRawInputs(parsedOverrides);
    console.log(`[publish:data] Compiling from ${files.length} override files...`);
  } else {
    console.log("[publish:data] Querying PostgreSQL via DATABASE_URL...");
    rawShows = await fetchRawShowsFromPostgres();
  }

  const compiled = compileAllSnapshots(rawShows);
  writeCompiledSnapshotsToDisk(compiled, outDir);

  const boardNames = Object.keys(compiled.boards);
  console.log(
    `[publish:data] Wrote shows.json (${compiled.showsIndex.shows.length} shows) and boards [${boardNames.join(", ")}] -> ${outDir}`
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[publish:data] Failed:", err);
    process.exit(1);
  });
}
