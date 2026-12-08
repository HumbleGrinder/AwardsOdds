import fs from "node:fs";
import path from "node:path";
import { createDbClient, REPO_ROOT } from "./db.js";
import { importOverrideData } from "./import-override.js";
import { runMigrations } from "./migrate.js";

async function main(): Promise<void> {
  const sql = createDbClient();
  try {
    console.log("[db:seed] Ensuring schema migrations are applied...");
    await runMigrations(sql);

    const overrideSlugs = ["critics-choice", "oscars", "oscars-nominations"];
    for (const slug of overrideSlugs) {
      const filePath = path.join(REPO_ROOT, `publisher/overrides/${slug}.json`);
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const { showId, rowsWritten } = await importOverrideData(sql, raw);
      console.log(`[db:seed] Seeded show '${slug}' (id=${showId}, ${rowsWritten} rows)`);
    }

    // Seed sample unmapped outcomes quarantine rows so map-cli is ready to verify
    const [oscarsRow] = await sql<Array<{ id: number }>>`
      SELECT id FROM award_shows WHERE slug = 'oscars' LIMIT 1
    `;
    if (oscarsRow) {
      await sql`
        INSERT INTO unmapped_outcomes (show_id, source, external_id, external_name, category_hint, raw_odds, resolved)
        VALUES
          (${oscarsRow.id}, 'bot_fanduel_on', 'best-picture::christopher-nolans-the-odyssey', 'Christopher Nolan''s The Odyssey', 'best-picture', '+185', FALSE),
          (${oscarsRow.id}, 'bot_draftkings_on', 'best-actor::t-chalamet-dune-pt-3', 'T. Chalamet (Dune Pt. 3)', 'best-actor', '+450', FALSE)
        ON CONFLICT (show_id, source, external_id) DO NOTHING
      `;
    }

    console.log("[db:seed] Complete. Run `pnpm publish:data` to compile static JSON snapshots.");
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[db:seed] Failed:", err);
    process.exit(1);
  });
}
