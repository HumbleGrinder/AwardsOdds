import { createDbClient } from "./db.js";

function getFlagValues(args: string[], flag: string): string[] {
  const values: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && i + 1 < args.length) {
      values.push(args[i + 1]!);
    }
  }
  return values;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const allShows = args.includes("--all");
  const showSlugs = getFlagValues(args, "--show");
  const includeContenders = args.includes("--include-contenders");
  const confirm = args.includes("--confirm");

  if (!allShows && showSlugs.length === 0) {
    throw new Error(
      "Usage:\n  pnpm db:clear-mock -- --show <slug> [--include-contenders] [--confirm]\n  pnpm db:clear-mock -- --all [--include-contenders] [--confirm]\n\nDefaults to dry-run; pass --confirm to delete rows."
    );
  }

  const sql = createDbClient();
  try {
    const shows = allShows
      ? await sql<Array<{ id: number; slug: string }>>`
          SELECT id, slug FROM award_shows ORDER BY sort_order ASC, id ASC
        `
      : await sql<Array<{ id: number; slug: string }>>`
          SELECT id, slug FROM award_shows WHERE slug = ANY(${showSlugs}) ORDER BY id ASC
        `;

    if (shows.length === 0) {
      throw new Error(
        allShows
          ? "No shows found in award_shows."
          : `No matching shows found for: ${showSlugs.join(", ")}`
      );
    }

    const showIds = shows.map((s) => s.id);
    const showLabels = shows.map((s) => s.slug).join(", ");

    const [counts] = await sql.unsafe<
      Array<{
        market_snapshots: string;
        manual_book_quotes: string;
        unmapped_outcomes: string;
        manual_ingest_runs: string;
        contenders: string;
      }>
    >(
      `
      SELECT
        (SELECT COUNT(*)::text
         FROM market_snapshots ms
         JOIN contenders c ON c.id = ms.contender_id
         JOIN categories cat ON cat.id = c.category_id
         WHERE cat.show_id = ANY($1::int[])) AS market_snapshots,
        (SELECT COUNT(*)::text
         FROM sportsbook_quotes sq
         JOIN contenders c ON c.id = sq.contender_id
         JOIN categories cat ON cat.id = c.category_id
         WHERE cat.show_id = ANY($1::int[]) AND sq.extraction_mode = 'manual') AS manual_book_quotes,
        (SELECT COUNT(*)::text
         FROM unmapped_outcomes
         WHERE show_id = ANY($1::int[])) AS unmapped_outcomes,
        (SELECT COUNT(*)::text
         FROM ingest_runs
         WHERE show_id = ANY($1::int[]) AND source = 'manual_override') AS manual_ingest_runs,
        (SELECT COUNT(*)::text
         FROM contenders c
         JOIN categories cat ON cat.id = c.category_id
         WHERE cat.show_id = ANY($1::int[])) AS contenders
      `,
      [showIds]
    );

    const summary = {
      shows: showLabels,
      marketSnapshots: Number(counts?.market_snapshots ?? 0),
      manualBookQuotes: Number(counts?.manual_book_quotes ?? 0),
      unmappedOutcomes: Number(counts?.unmapped_outcomes ?? 0),
      manualIngestRuns: Number(counts?.manual_ingest_runs ?? 0),
      contenders: Number(counts?.contenders ?? 0),
    };

    console.log(`\n=== db:clear-mock ${confirm ? "EXECUTE" : "DRY-RUN"} (${summary.shows}) ===`);
    console.log(`  market_snapshots (all)           : ${summary.marketSnapshots}`);
    console.log(`  sportsbook_quotes (manual only)  : ${summary.manualBookQuotes}`);
    console.log(`  unmapped_outcomes                : ${summary.unmappedOutcomes}`);
    console.log(`  ingest_runs (manual_override)    : ${summary.manualIngestRuns}`);
    console.log(
      `  contenders                       : ${summary.contenders}${includeContenders ? " (WILL DELETE)" : " (preserved)"}`
    );

    if (!confirm) {
      console.log("\n[db:clear-mock] Dry-run only — zero rows modified. Re-run with --confirm to execute.");
      return;
    }

    await sql.begin(async (tx) => {
      await tx.unsafe(
        `
        DELETE FROM market_snapshots
        WHERE contender_id IN (
          SELECT c.id FROM contenders c
          JOIN categories cat ON cat.id = c.category_id
          WHERE cat.show_id = ANY($1::int[])
        )
        `,
        [showIds]
      );

      await tx.unsafe(
        `
        DELETE FROM sportsbook_quotes
        WHERE extraction_mode = 'manual'
          AND contender_id IN (
            SELECT c.id FROM contenders c
            JOIN categories cat ON cat.id = c.category_id
            WHERE cat.show_id = ANY($1::int[])
          )
        `,
        [showIds]
      );

      await tx.unsafe(`DELETE FROM unmapped_outcomes WHERE show_id = ANY($1::int[])`, [showIds]);

      await tx.unsafe(
        `DELETE FROM ingest_runs WHERE show_id = ANY($1::int[]) AND source = 'manual_override'`,
        [showIds]
      );

      if (includeContenders) {
        await tx.unsafe(
          `
          DELETE FROM contenders
          WHERE category_id IN (
            SELECT id FROM categories WHERE show_id = ANY($1::int[])
          )
          `,
          [showIds]
        );
      }
    });

    console.log(`[db:clear-mock] Cleared mock rows cleanly for [${summary.shows}].`);
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[db:clear-mock] Failed:", err);
    process.exit(1);
  });
}
