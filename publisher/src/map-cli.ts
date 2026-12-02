import { createDbClient } from "./db.js";

function getFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

async function listMappings(args: string[]): Promise<void> {
  const showFilter = getFlag(args, "--show");
  const sql = createDbClient();
  try {
    const unmapped = showFilter
      ? await sql<
          Array<{
            id: number;
            show_slug: string;
            source: string;
            external_id: string;
            external_name: string;
            category_hint: string | null;
            raw_odds: string | null;
            last_seen_at: Date;
          }>
        >`
          SELECT u.id, s.slug AS show_slug, u.source, u.external_id, u.external_name,
                 u.category_hint, u.raw_odds, u.last_seen_at
          FROM unmapped_outcomes u
          JOIN award_shows s ON s.id = u.show_id
          WHERE u.resolved = FALSE AND s.slug = ${showFilter}
          ORDER BY u.last_seen_at DESC, u.id ASC
        `
      : await sql<
          Array<{
            id: number;
            show_slug: string;
            source: string;
            external_id: string;
            external_name: string;
            category_hint: string | null;
            raw_odds: string | null;
            last_seen_at: Date;
          }>
        >`
          SELECT u.id, s.slug AS show_slug, u.source, u.external_id, u.external_name,
                 u.category_hint, u.raw_odds, u.raw_odds, u.last_seen_at
          FROM unmapped_outcomes u
          JOIN award_shows s ON s.id = u.show_id
          WHERE u.resolved = FALSE
          ORDER BY u.last_seen_at DESC, u.id ASC
        `;

    console.log(`\n=== Unresolved Unmapped Outcomes (${unmapped.length}) ===`);
    if (unmapped.length === 0) {
      console.log("Queue is clean — zero unresolved outcomes.");
    } else {
      for (const row of unmapped) {
        console.log(
          `  [unmapped_id=${row.id}] show=${row.show_slug} | src=${row.source} | ext="${row.external_id}" ("${row.external_name}") | cat_hint=${row.category_hint ?? "—"} | odds=${row.raw_odds ?? "—"}`
        );
      }
    }

    const counts = await sql<Array<{ show_slug: string; source: string; cnt: string }>>`
      SELECT s.slug AS show_slug, m.source, COUNT(*)::text AS cnt
      FROM external_mappings m
      JOIN award_shows s ON s.id = m.show_id
      GROUP BY s.slug, m.source
      ORDER BY s.slug ASC, m.source ASC
    `;

    console.log(`\n=== Active External Mappings Summary ===`);
    for (const c of counts) {
      console.log(`  ${c.show_slug.padEnd(16)} | ${c.source.padEnd(18)} | ${c.cnt} mapped contenders`);
    }

    if (showFilter) {
      const contenders = await sql<
        Array<{ id: number; cat_slug: string; slug: string; name: string }>
      >`
        SELECT c.id, cat.slug AS cat_slug, c.slug, c.name
        FROM contenders c
        JOIN categories cat ON cat.id = c.category_id
        JOIN award_shows s ON s.id = cat.show_id
        WHERE s.slug = ${showFilter} AND c.is_active = TRUE
        ORDER BY cat.sort_order ASC, c.id ASC
      `;
      console.log(`\n=== Canonical Contenders for '${showFilter}' ===`);
      for (const c of contenders) {
        console.log(`  [contender_id=${c.id}] ${c.cat_slug} :: ${c.slug} ("${c.name}")`);
      }
    }
  } finally {
    await sql.end();
  }
}

async function linkMapping(args: string[]): Promise<void> {
  const unmappedIdStr = getFlag(args, "--unmapped-id");
  const contenderIdStr = getFlag(args, "--contender-id");

  if (!contenderIdStr) {
    throw new Error(
      "Usage:\n  pnpm map:link -- --unmapped-id <id> --contender-id <id>\n  OR\n  pnpm map:link -- --show <slug> --source <src> --external-id <extId> --external-name <name> --contender-id <id>"
    );
  }
  const contenderId = parseInt(contenderIdStr, 10);
  if (!Number.isFinite(contenderId)) {
    throw new Error(`Invalid --contender-id: ${contenderIdStr}`);
  }

  const sql = createDbClient();
  try {
    if (unmappedIdStr) {
      const unmappedId = parseInt(unmappedIdStr, 10);
      if (!Number.isFinite(unmappedId)) {
        throw new Error(`Invalid --unmapped-id: ${unmappedIdStr}`);
      }

      await sql.begin(async (tx) => {
        const [u] = await tx.unsafe<
          Array<{
            id: number;
            show_id: number;
            source: string;
            external_id: string;
            external_name: string;
          }>
        >(
          `SELECT id, show_id, source, external_id, external_name FROM unmapped_outcomes WHERE id = $1`,
          [unmappedId]
        );
        if (!u) {
          throw new Error(`unmapped_outcomes id=${unmappedId} not found`);
        }

        await tx.unsafe(
          `
          INSERT INTO external_mappings (show_id, source, external_id, external_name, contender_id)
          VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (show_id, source, external_id) DO UPDATE SET
            external_name = EXCLUDED.external_name,
            contender_id = EXCLUDED.contender_id
          `,
          [u.show_id, u.source, u.external_id, u.external_name, contenderId]
        );

        await tx.unsafe(`UPDATE unmapped_outcomes SET resolved = TRUE WHERE id = $1`, [unmappedId]);
        console.log(
          `[map:link] Linked unmapped_id=${unmappedId} (${u.source} "${u.external_id}") -> contender_id=${contenderId}`
        );
      });
      return;
    }

    const showSlug = getFlag(args, "--show");
    const source = getFlag(args, "--source");
    const externalId = getFlag(args, "--external-id");
    const externalName = getFlag(args, "--external-name") ?? externalId;

    if (!showSlug || !source || !externalId || !externalName) {
      throw new Error(
        "Direct link requires --show, --source, --external-id, and --contender-id."
      );
    }

    await sql.begin(async (tx) => {
      const [showRow] = await tx.unsafe<Array<{ id: number }>>(
        `SELECT id FROM award_shows WHERE slug = $1`,
        [showSlug]
      );
      if (!showRow) {
        throw new Error(`Show slug '${showSlug}' not found`);
      }

      await tx.unsafe(
        `
        INSERT INTO external_mappings (show_id, source, external_id, external_name, contender_id)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (show_id, source, external_id) DO UPDATE SET
          external_name = EXCLUDED.external_name,
          contender_id = EXCLUDED.contender_id
        `,
        [showRow.id, source, externalId, externalName, contenderId]
      );

      await tx.unsafe(
        `
        UPDATE unmapped_outcomes
        SET resolved = TRUE
        WHERE show_id = $1 AND source = $2 AND external_id = $3
        `,
        [showRow.id, source, externalId]
      );

      console.log(
        `[map:link] Linked ${showSlug} / ${source} "${externalId}" -> contender_id=${contenderId}`
      );
    });
  } finally {
    await sql.end();
  }
}

async function main(): Promise<void> {
  const [subcommand, ...rest] = process.argv.slice(2);
  if (subcommand === "list") {
    await listMappings(rest);
  } else if (subcommand === "link") {
    await linkMapping(rest);
  } else {
    throw new Error(`Unknown map-cli command '${subcommand ?? ""}'. Expected 'list' or 'link'.`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[map-cli] Error:", err);
    process.exit(1);
  });
}
