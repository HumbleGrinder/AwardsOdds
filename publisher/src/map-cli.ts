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
                 u.category_hint, u.raw_odds, u.last_seen_at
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

export function slugifyCanonical(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function splitParentheticalName(rawName: string): { cleanName: string; filmHint: string } {
  const trimmed = rawName.trim();
  const match = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(trimmed);
  if (!match) {
    return { cleanName: trimmed, filmHint: "" };
  }
  const prefix = match[1]!.trim();
  const hint = match[2]!.trim();
  if (!prefix) {
    return { cleanName: trimmed, filmHint: "" };
  }
  return { cleanName: prefix, filmHint: hint };
}

async function promoteUnmapped(args: string[]): Promise<void> {
  const unmappedIdStr = getFlag(args, "--unmapped-id");
  if (!unmappedIdStr) {
    throw new Error(
      "Usage:\n  pnpm map:promote -- --unmapped-id <id> [--name \"...\"] [--film-sub \"...\"] [--category <slug>] [--slug <slug>]"
    );
  }
  const unmappedId = parseInt(unmappedIdStr, 10);
  if (!Number.isFinite(unmappedId) || unmappedId <= 0) {
    throw new Error(`Invalid --unmapped-id: ${unmappedIdStr}`);
  }

  const nameOverride = getFlag(args, "--name")?.trim();
  const filmSubOverride = getFlag(args, "--film-sub")?.trim();
  const categoryOverride = getFlag(args, "--category")?.trim();
  const slugOverride = getFlag(args, "--slug")?.trim();

  const sql = createDbClient();
  try {
    await sql.begin(async (tx) => {
      const [u] = await tx.unsafe<
        Array<{
          id: number;
          show_id: number;
          source: string;
          external_id: string;
          external_name: string;
          category_hint: string | null;
        }>
      >(
        `SELECT id, show_id, source, external_id, external_name, category_hint
         FROM unmapped_outcomes
         WHERE id = $1`,
        [unmappedId]
      );
      if (!u) {
        throw new Error(`unmapped_outcomes id=${unmappedId} not found`);
      }

      const categorySlug = categoryOverride ?? u.category_hint ?? "";
      if (!categorySlug) {
        throw new Error(
          `unmapped_id=${unmappedId} has no category_hint; pass --category <slug>.`
        );
      }

      const [cat] = await tx.unsafe<
        Array<{ id: number; slug: string; is_person_cat: boolean }>
      >(
        `SELECT id, slug, is_person_cat
         FROM categories
         WHERE show_id = $1 AND slug = $2`,
        [u.show_id, categorySlug]
      );
      if (!cat) {
        throw new Error(
          `Category '${categorySlug}' not found for show_id=${u.show_id}`
        );
      }

      const parsed = cat.is_person_cat
        ? splitParentheticalName(u.external_name)
        : { cleanName: u.external_name.trim(), filmHint: "" };

      const finalName = nameOverride || parsed.cleanName;
      const finalFilmSub = filmSubOverride ?? parsed.filmHint;
      const finalSlug = slugOverride || slugifyCanonical(finalName);
      if (!finalSlug) {
        throw new Error(`Could not derive non-empty slug from '${finalName}'`);
      }

      const [contender] = await tx.unsafe<Array<{ id: number }>>(
        `
        INSERT INTO contenders (category_id, slug, name, film_sub, has_pic, is_active)
        VALUES ($1, $2, $3, $4, $5, TRUE)
        ON CONFLICT (category_id, slug) DO UPDATE SET
          name = EXCLUDED.name,
          film_sub = CASE WHEN EXCLUDED.film_sub <> '' THEN EXCLUDED.film_sub ELSE contenders.film_sub END,
          has_pic = EXCLUDED.has_pic,
          is_active = TRUE
        RETURNING id
        `,
        [cat.id, finalSlug, finalName, finalFilmSub, cat.is_person_cat]
      );
      const contenderId = contender!.id;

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

      await tx.unsafe(`UPDATE unmapped_outcomes SET resolved = TRUE WHERE id = $1`, [
        unmappedId,
      ]);

      console.log(
        `[map:promote] Promoted unmapped_id=${unmappedId} -> contender_id=${contenderId} (${cat.slug} :: ${finalSlug}, "${finalName}"${finalFilmSub ? ` · ${finalFilmSub}` : ""})`
      );
    });
  } finally {
    await sql.end();
  }
}

async function ignoreUnmapped(args: string[]): Promise<void> {
  const rawIds = getFlag(args, "--unmapped-id");
  if (!rawIds) {
    throw new Error("Usage:\n  pnpm map:ignore -- --unmapped-id <id[,id2,...]>");
  }

  const ids = rawIds
    .split(",")
    .map((part) => parseInt(part.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);

  if (ids.length === 0 || ids.length !== rawIds.split(",").length) {
    throw new Error(`Invalid --unmapped-id list: ${rawIds}`);
  }

  const sql = createDbClient();
  try {
    const updated = await sql.unsafe<Array<{ id: number }>>(
      `
      UPDATE unmapped_outcomes
      SET resolved = TRUE
      WHERE id = ANY($1::int[])
      RETURNING id
      `,
      [ids]
    );
    console.log(
      `[map:ignore] Muted ${updated.length} unmapped outcome(s): [${updated.map((r) => r.id).join(", ")}]`
    );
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
  } else if (subcommand === "promote") {
    await promoteUnmapped(rest);
  } else if (subcommand === "ignore") {
    await ignoreUnmapped(rest);
  } else {
    throw new Error(
      `Unknown map-cli command '${subcommand ?? ""}'. Expected 'list', 'link', 'promote', or 'ignore'.`
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[map-cli] Error:", err);
    process.exit(1);
  });
}
