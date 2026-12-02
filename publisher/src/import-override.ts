import fs from "node:fs";
import path from "node:path";
import type { Sql } from "postgres";
import { amToPctExact, OverrideShowSchema, roundTo, type OverrideShow } from "@awardsodds/shared";
import { createDbClient, REPO_ROOT } from "./db.js";

export async function importOverrideData(
  sql: Sql,
  rawOverride: unknown,
  refNow: Date = new Date()
): Promise<{ showId: number; rowsWritten: number }> {
  const data: OverrideShow = OverrideShowSchema.parse(rawOverride);
  const nowIso = refNow.toISOString();
  const prev24hIso = new Date(refNow.getTime() - 24 * 3600 * 1000).toISOString();

  let rowsWritten = 0;

  const showId = await sql.begin(async (tx) => {
    const [showRow] = await tx.unsafe<Array<{ id: number }>>(
      `
      INSERT INTO award_shows (slug, name, short_name, subtitle, ceremony_date, status, sort_order, stale_after_hours)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (slug) DO UPDATE SET
        name = EXCLUDED.name,
        short_name = EXCLUDED.short_name,
        subtitle = EXCLUDED.subtitle,
        ceremony_date = EXCLUDED.ceremony_date,
        status = EXCLUDED.status,
        sort_order = EXCLUDED.sort_order,
        stale_after_hours = EXCLUDED.stale_after_hours
      RETURNING id
      `,
      [
        data.slug,
        data.name,
        data.shortName,
        data.subtitle,
        data.ceremonyDate,
        data.status,
        data.sortOrder,
        data.staleAfterHours,
      ]
    );
    const currentShowId = showRow!.id;

    // Refresh show catalysts cleanly
    await tx.unsafe(`DELETE FROM catalysts WHERE show_id = $1`, [currentShowId]);
    for (const catMarker of data.catalysts) {
      await tx.unsafe(
        `
        INSERT INTO catalysts (show_id, event_date, label, short_label, is_active)
        VALUES ($1, $2, $3, $4, TRUE)
        `,
        [currentShowId, catMarker.eventDate, catMarker.label, catMarker.shortLabel]
      );
      rowsWritten++;
    }

    for (const cat of data.categories) {
      const [catRow] = await tx.unsafe<Array<{ id: number }>>(
        `
        INSERT INTO categories (show_id, slug, name, short_name, subtitle, sort_order, is_person_cat, is_active)
        VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
        ON CONFLICT (show_id, slug) DO UPDATE SET
          name = EXCLUDED.name,
          short_name = EXCLUDED.short_name,
          subtitle = EXCLUDED.subtitle,
          sort_order = EXCLUDED.sort_order,
          is_person_cat = EXCLUDED.is_person_cat,
          is_active = TRUE
        RETURNING id
        `,
        [
          currentShowId,
          cat.slug,
          cat.name,
          cat.shortName,
          cat.subtitle,
          cat.sortOrder,
          cat.isPersonCat,
        ]
      );
      const categoryId = catRow!.id;

      for (const contender of cat.contenders) {
        const [contenderRow] = await tx.unsafe<Array<{ id: number }>>(
          `
          INSERT INTO contenders (category_id, slug, name, film_sub, has_pic, is_active)
          VALUES ($1, $2, $3, $4, $5, TRUE)
          ON CONFLICT (category_id, slug) DO UPDATE SET
            name = EXCLUDED.name,
            film_sub = EXCLUDED.film_sub,
            has_pic = EXCLUDED.has_pic,
            is_active = TRUE
          RETURNING id
          `,
          [categoryId, contender.slug, contender.name, contender.filmSub, cat.isPersonCat]
        );
        const contenderId = contenderRow!.id;
        rowsWritten++;

        // Seed canonical external_mappings for smooth R&D bot plug-in
        const defaultSources = [
          "polymarket",
          "kalshi",
          "bot_fanduel_on",
          "bot_draftkings_on",
        ];
        for (const src of defaultSources) {
          const extId = `${cat.slug}::${contender.slug}`;
          await tx.unsafe(
            `
            INSERT INTO external_mappings (show_id, source, external_id, external_name, contender_id)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (show_id, source, external_id) DO UPDATE SET
              external_name = EXCLUDED.external_name,
              contender_id = EXCLUDED.contender_id
            `,
            [currentShowId, src, extId, contender.name, contenderId]
          );
        }

        // Replace market_snapshots for clean deterministic history + 24h delta when importing override
        await tx.unsafe(`DELETE FROM market_snapshots WHERE contender_id = $1`, [contenderId]);

        if (contender.polyHistory) {
          for (const [dateStr, prob] of contender.polyHistory) {
            const snapTs = dateStr.includes("T") ? dateStr : `${dateStr}T12:00:00Z`;
            await tx.unsafe(
              `
              INSERT INTO market_snapshots (contender_id, source, prob_pct, captured_at)
              VALUES ($1, 'polymarket', $2, $3)
              `,
              [contenderId, prob, snapTs]
            );
            rowsWritten++;
          }
        }

        if (contender.kalshiHistory) {
          for (const [dateStr, prob] of contender.kalshiHistory) {
            const snapTs = dateStr.includes("T") ? dateStr : `${dateStr}T12:00:00Z`;
            await tx.unsafe(
              `
              INSERT INTO market_snapshots (contender_id, source, prob_pct, captured_at)
              VALUES ($1, 'kalshi', $2, $3)
              `,
              [contenderId, prob, snapTs]
            );
            rowsWritten++;
          }
        }

        if (contender.polyPrev24hPct !== undefined && contender.polyPrev24hPct !== null) {
          await tx.unsafe(
            `
            INSERT INTO market_snapshots (contender_id, source, prob_pct, captured_at)
            VALUES ($1, 'polymarket', $2, $3)
            `,
            [contenderId, contender.polyPrev24hPct, prev24hIso]
          );
          rowsWritten++;
        }

        if (contender.polyPct !== null) {
          await tx.unsafe(
            `
            INSERT INTO market_snapshots (contender_id, source, prob_pct, captured_at)
            VALUES ($1, 'polymarket', $2, $3)
            `,
            [contenderId, contender.polyPct, nowIso]
          );
          rowsWritten++;
        }

        if (contender.kalshiPct !== undefined && contender.kalshiPct !== null) {
          await tx.unsafe(
            `
            INSERT INTO market_snapshots (contender_id, source, prob_pct, captured_at)
            VALUES ($1, 'kalshi', $2, $3)
            `,
            [contenderId, contender.kalshiPct, nowIso]
          );
          rowsWritten++;
        }

        // Deactivate previous manual quotes and insert fresh active quotes
        await tx.unsafe(
          `UPDATE sportsbook_quotes SET is_active = FALSE WHERE contender_id = $1 AND extraction_mode = 'manual'`,
          [contenderId]
        );

        for (const bq of contender.books) {
          const implied = roundTo(amToPctExact(bq.oddsAmerican), 2);
          await tx.unsafe(
            `
            INSERT INTO sportsbook_quotes (contender_id, book, odds_american, implied_pct, extraction_mode, is_active, captured_at)
            VALUES ($1, $2, $3, $4, 'manual', TRUE, $5)
            `,
            [contenderId, bq.book, bq.oddsAmerican, implied, nowIso]
          );
          rowsWritten++;
        }
      }
    }

    await tx.unsafe(
      `
      INSERT INTO ingest_runs (show_id, source, status, rows_written, unmapped_cnt, started_at, finished_at)
      VALUES ($1, 'manual_override', 'ok', $2, 0, $3, NOW())
      `,
      [currentShowId, rowsWritten, nowIso]
    );

    return currentShowId;
  });

  return { showId, rowsWritten };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const overridesDir = path.join(REPO_ROOT, "publisher/overrides");

  let files: string[] = [];
  if (args.length === 0 || args.includes("--all")) {
    files = fs
      .readdirSync(overridesDir)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => path.join(overridesDir, f));
  } else {
    files = args.map((arg) => (path.isAbsolute(arg) ? arg : path.resolve(process.cwd(), arg)));
  }

  if (files.length === 0) {
    throw new Error("No override JSON files found in publisher/overrides/");
  }

  const sql = createDbClient();
  try {
    for (const filePath of files) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const { showId, rowsWritten } = await importOverrideData(sql, parsed);
      console.log(
        `[db:import-override] Imported ${path.basename(filePath)} -> show_id=${showId} (${rowsWritten} rows)`
      );
    }
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[db:import-override] Failed:", err);
    process.exit(1);
  });
}
