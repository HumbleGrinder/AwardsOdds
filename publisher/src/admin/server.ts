import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDbClient, REPO_ROOT } from "../db.js";
import {
  DEFAULT_MANIFEST_PATH,
  DEFAULT_WEB_PUBLIC_DIR,
  loadMediaManifest,
  publicAssetExists,
  saveMediaManifest,
  type MediaEntry,
} from "../media-manifest.js";
import {
  compileAllSnapshots,
  fetchRawShowsFromPostgres,
  writeCompiledSnapshotsToDisk,
} from "../publish.js";
import {
  collectContendersFromFiles,
  collectContendersFromPostgres,
  type ContenderTarget,
} from "../sync-images.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TMDB_API_BASE = "https://api.themoviedb.org/3";
const TMDB_IMG_BASE = "https://image.tmdb.org/t/p";
const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB for high-res uploads

export interface AdminServerOptions {
  manifestPath?: string;
  publicDir?: string;
  originalsDir?: string;
  marketsJsonPath?: string;
  uiHtmlPath?: string;
  fetchImpl?: typeof fetch;
}

function loadDotEnvIfPresent(): void {
  const envPath = path.join(REPO_ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['\u2019`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function isSafeSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) && slug.length <= 160;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error("Request body too large");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

function decodeDataUrlOrBase64(raw: string): Buffer {
  const idx = raw.indexOf(",");
  const b64 = raw.startsWith("data:") && idx !== -1 ? raw.slice(idx + 1) : raw;
  return Buffer.from(b64, "base64");
}

function writeFileAtomic(targetPath: string, data: Buffer | string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, data);
  fs.renameSync(tmpPath, targetPath);
}

export function createAdminServer(opts: AdminServerOptions = {}): http.Server {
  const manifestPath = opts.manifestPath ?? DEFAULT_MANIFEST_PATH;
  const publicDir = opts.publicDir ?? DEFAULT_WEB_PUBLIC_DIR;
  const originalsDir = opts.originalsDir ?? path.join(REPO_ROOT, "publisher/.originals");
  const marketsJsonPath = opts.marketsJsonPath ?? path.join(REPO_ROOT, "collectors/markets.json");
  const uiHtmlPath = opts.uiHtmlPath ?? path.join(__dirname, "ui.html");
  const fetchImpl = opts.fetchImpl ?? fetch;

  async function buildMediaList() {
    const manifest = loadMediaManifest(manifestPath);
    const byKey = new Map<
      string,
      {
        kind: "movie" | "person";
        slug: string;
        name: string;
        filmSub: string;
        img: string | null;
        hasOriginal: boolean;
        status: string;
        tmdbId: number | null;
        matchedName: string | null;
        releaseDate: string | null;
      }
    >();

    const addTarget = (t: ContenderTarget) => {
      const key = `${t.kind}:${t.slug}`;
      if (byKey.has(key)) return;
      const bucket = t.kind === "movie" ? manifest.movies : manifest.people;
      const entry = bucket[t.slug];
      const subDir = t.kind === "movie" ? "movies" : "people";
      const expectedWebPath = `/images/${subDir}/${t.slug}.jpg`;
      const candidateImg = entry?.path ?? expectedWebPath;
      const imgExists = publicAssetExists(candidateImg, publicDir);
      const origPath = path.join(originalsDir, subDir, `${t.slug}.jpg`);

      byKey.set(key, {
        kind: t.kind,
        slug: t.slug,
        name: t.name,
        filmSub: t.filmSub ?? "",
        img: imgExists ? candidateImg : null,
        hasOriginal: fs.existsSync(origPath),
        status: imgExists ? entry?.status ?? "ok" : entry?.status ?? "missing_image",
        tmdbId: entry?.tmdbId ?? null,
        matchedName: entry?.matchedName ?? null,
        releaseDate: entry?.releaseDate ?? null,
      });
    };

    if (process.env.DATABASE_URL) {
      try {
        for (const t of await collectContendersFromPostgres()) {
          addTarget(t);
        }
      } catch {
        // Fall back to local files + manifest
      }
    }

    for (const t of collectContendersFromFiles(REPO_ROOT)) {
      addTarget(t);
    }

    for (const [slug, entry] of Object.entries(manifest.movies)) {
      addTarget({ kind: "movie", slug, name: entry.name });
    }
    for (const [slug, entry] of Object.entries(manifest.people)) {
      addTarget({ kind: "person", slug, name: entry.name });
    }

    return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  return http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const pathname = reqUrl.pathname;
      const method = (req.method ?? "GET").toUpperCase();

      // 1. Serve Admin UI HTML
      if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        const html = fs.readFileSync(uiHtmlPath, "utf8");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(html);
        return;
      }

      // 2. Serve local images directly with no-store so crops update immediately
      if (method === "GET" && pathname.startsWith("/images/")) {
        const rel = pathname.replace(/^\/+/, "");
        const abs = path.resolve(publicDir, rel);
        if (!abs.startsWith(path.resolve(publicDir)) || !fs.existsSync(abs)) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        res.writeHead(200, {
          "Content-Type": abs.endsWith(".png") ? "image/png" : "image/jpeg",
          "Cache-Control": "no-store",
        });
        fs.createReadStream(abs).pipe(res);
        return;
      }

      // 3. Status endpoint
      if (method === "GET" && pathname === "/api/status") {
        let dbConnected = false;
        if (process.env.DATABASE_URL) {
          const sql = createDbClient();
          try {
            await sql`SELECT 1`;
            dbConnected = true;
          } catch {
            dbConnected = false;
          } finally {
            await sql.end();
          }
        }
        const items = await buildMediaList();
        const missing = items.filter((i) => !i.img).length;
        sendJson(res, 200, {
          hasDatabase: dbConnected,
          hasTmdbToken: Boolean(process.env.TMDB_READ_ACCESS_TOKEN?.trim()),
          mediaCounts: {
            total: items.length,
            ok: items.length - missing,
            missing,
          },
        });
        return;
      }

      // 4. Media list
      if (method === "GET" && pathname === "/api/media") {
        const items = await buildMediaList();
        sendJson(res, 200, { items });
        return;
      }

      // 5. Serve uncropped original (or current image) for re-cropping
      if (method === "GET" && pathname === "/api/media/original") {
        const kind = reqUrl.searchParams.get("kind");
        const slug = reqUrl.searchParams.get("slug") ?? "";
        if ((kind !== "movie" && kind !== "person") || !isSafeSlug(slug)) {
          sendJson(res, 400, { error: "Invalid kind or slug" });
          return;
        }
        const subDir = kind === "movie" ? "movies" : "people";
        const origAbs = path.join(originalsDir, subDir, `${slug}.jpg`);
        const curAbs = path.join(publicDir, "images", subDir, `${slug}.jpg`);
        const target = fs.existsSync(origAbs) ? origAbs : curAbs;
        if (!fs.existsSync(target)) {
          res.writeHead(404);
          res.end("No image");
          return;
        }
        res.writeHead(200, {
          "Content-Type": "image/jpeg",
          "Cache-Control": "no-store",
        });
        fs.createReadStream(target).pipe(res);
        return;
      }

      // 6. Save cropped image (+ preserve original + update manifest + backfill Postgres)
      if (method === "POST" && pathname === "/api/media/crop") {
        const body = await readJsonBody<{
          kind?: string;
          slug?: string;
          name?: string;
          tmdbId?: number | null;
          jpegBase64?: string;
          originalBase64?: string | null;
        }>(req);

        const kind = body.kind;
        const slug = (body.slug ?? "").trim();
        const name = (body.name ?? slug).trim();
        if ((kind !== "movie" && kind !== "person") || !isSafeSlug(slug) || !body.jpegBase64) {
          sendJson(res, 400, { error: "Missing or invalid kind, slug, or jpegBase64" });
          return;
        }

        const subDir = kind === "movie" ? "movies" : "people";
        const destAbs = path.join(publicDir, "images", subDir, `${slug}.jpg`);
        const origAbs = path.join(originalsDir, subDir, `${slug}.jpg`);

        // Preserve uncropped original before overwriting
        if (body.originalBase64) {
          writeFileAtomic(origAbs, decodeDataUrlOrBase64(body.originalBase64));
        } else if (!fs.existsSync(origAbs) && fs.existsSync(destAbs)) {
          fs.mkdirSync(path.dirname(origAbs), { recursive: true });
          fs.copyFileSync(destAbs, origAbs);
        }

        const croppedBuf = decodeDataUrlOrBase64(body.jpegBase64);
        writeFileAtomic(destAbs, croppedBuf);

        const webPath = `/images/${subDir}/${slug}.jpg`;
        const manifest = loadMediaManifest(manifestPath);
        const bucket = kind === "movie" ? manifest.movies : manifest.people;
        const prev = bucket[slug];
        const nextEntry: MediaEntry = {
          ...(prev ?? {}),
          name: prev?.name || name,
          ...(typeof body.tmdbId === "number" && Number.isFinite(body.tmdbId)
            ? { tmdbId: body.tmdbId }
            : {}),
          path: webPath,
          status: "manual",
          fetchedAt: new Date().toISOString(),
        };
        delete nextEntry.skip;
        bucket[slug] = nextEntry;
        saveMediaManifest(manifest, manifestPath);

        if (process.env.DATABASE_URL) {
          const sql = createDbClient();
          try {
            await sql`
              UPDATE contenders c
              SET
                image_url = ${webPath},
                tmdb_id = COALESCE(${nextEntry.tmdbId ?? null}, c.tmdb_id)
              FROM categories cat
              WHERE c.category_id = cat.id
                AND cat.is_person_cat = ${kind === "person"}
                AND c.slug = ${slug}
            `;
          } catch {
            // Non-fatal if DB unavailable or unmigrated
          } finally {
            await sql.end();
          }
        }

        sendJson(res, 200, { ok: true, path: webPath, entry: nextEntry });
        return;
      }

      // 7. Live TMDB search for Media Modal
      if (method === "GET" && pathname === "/api/tmdb/search") {
        const token = process.env.TMDB_READ_ACCESS_TOKEN?.trim();
        if (!token) {
          sendJson(res, 400, { error: "TMDB_READ_ACCESS_TOKEN is not set in .env" });
          return;
        }
        const kind = reqUrl.searchParams.get("kind");
        const q = (reqUrl.searchParams.get("q") ?? "").trim();
        if ((kind !== "movie" && kind !== "person") || !q) {
          sendJson(res, 400, { error: "Missing kind or q" });
          return;
        }

        const endpoint =
          kind === "movie"
            ? `${TMDB_API_BASE}/search/movie?query=${encodeURIComponent(q)}&include_adult=false`
            : `${TMDB_API_BASE}/search/person?query=${encodeURIComponent(q)}&include_adult=false`;

        const tmdbRes = await fetchImpl(endpoint, {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        });
        if (!tmdbRes.ok) {
          sendJson(res, 502, { error: `TMDB HTTP ${tmdbRes.status}` });
          return;
        }
        const data = (await tmdbRes.json()) as { results?: Array<Record<string, unknown>> };
        const results = (data.results ?? []).slice(0, 12).map((r) => {
          const imgPath =
            kind === "movie"
              ? (r.poster_path as string | null | undefined)
              : (r.profile_path as string | null | undefined);
          return {
            id: Number(r.id),
            name: String(kind === "movie" ? r.title ?? "" : r.name ?? ""),
            sub: String(
              kind === "movie"
                ? (r.release_date as string | undefined) || "TBA"
                : (r.known_for_department as string | undefined) || ""
            ),
            thumbUrl: imgPath ? `${TMDB_IMG_BASE}/w185${imgPath}` : null,
            fullUrl: imgPath
              ? `${TMDB_IMG_BASE}/${kind === "movie" ? "w500" : "w342"}${imgPath}`
              : null,
          };
        });

        sendJson(res, 200, { results });
        return;
      }

      // 8. Fetch external image URL server-side to avoid CORS taint in <canvas>
      if (method === "POST" && pathname === "/api/media/fetch-url") {
        const body = await readJsonBody<{ url?: string }>(req);
        const rawUrl = (body.url ?? "").trim();
        if (!/^https?:\/\//i.test(rawUrl)) {
          sendJson(res, 400, { error: "URL must start with http:// or https://" });
          return;
        }
        const imgRes = await fetchImpl(rawUrl);
        if (!imgRes.ok) {
          sendJson(res, 502, { error: `Failed to fetch URL (HTTP ${imgRes.status})` });
          return;
        }
        const contentType = imgRes.headers.get("content-type") ?? "image/jpeg";
        if (!contentType.toLowerCase().startsWith("image/")) {
          sendJson(res, 400, { error: `URL did not return an image (${contentType})` });
          return;
        }
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (buf.length > 15 * 1024 * 1024) {
          sendJson(res, 400, { error: "Image exceeds 15 MB limit" });
          return;
        }
        const mime = contentType.split(";")[0]!.trim();
        sendJson(res, 200, { dataUrl: `data:${mime};base64,${buf.toString("base64")}` });
        return;
      }

      // 9. Contender Manager: list shows, categories, contenders, and unmapped outcomes
      if (method === "GET" && pathname === "/api/contenders") {
        if (!process.env.DATABASE_URL) {
          sendJson(res, 400, { error: "DATABASE_URL is not configured" });
          return;
        }
        const sql = createDbClient();
        try {
          const shows = await sql`
            SELECT id, slug, name, short_name, status
            FROM award_shows
            ORDER BY sort_order ASC, ceremony_date ASC, id ASC
          `;
          const categories = await sql`
            SELECT id, show_id, slug, name, short_name, is_person_cat
            FROM categories
            WHERE is_active = TRUE
            ORDER BY sort_order ASC, id ASC
          `;
          const contenders = await sql`
            SELECT
              c.id,
              c.category_id,
              c.slug,
              c.name,
              COALESCE(c.film_sub, '') AS film_sub,
              c.has_pic,
              c.is_active,
              COALESCE(m.mapping_cnt, 0)::int AS mapping_cnt,
              COALESCE(s.snap_cnt, 0)::int AS snap_cnt
            FROM contenders c
            LEFT JOIN (
              SELECT contender_id, COUNT(*) AS mapping_cnt
              FROM external_mappings
              GROUP BY contender_id
            ) m ON m.contender_id = c.id
            LEFT JOIN (
              SELECT contender_id, COUNT(*) AS snap_cnt
              FROM market_snapshots
              GROUP BY contender_id
            ) s ON s.contender_id = c.id
            ORDER BY c.is_active DESC, c.name ASC, c.id ASC
          `;
          const unmapped = await sql`
            SELECT
              u.id,
              u.show_id,
              s.slug AS show_slug,
              u.source,
              u.external_id,
              u.external_name,
              COALESCE(u.category_hint, '') AS category_hint,
              COALESCE(u.raw_odds, '') AS raw_odds,
              u.last_seen_at
            FROM unmapped_outcomes u
            JOIN award_shows s ON s.id = u.show_id
            WHERE u.resolved = FALSE
            ORDER BY u.last_seen_at DESC
            LIMIT 200
          `;
          sendJson(res, 200, { shows, categories, contenders, unmapped });
        } finally {
          await sql.end();
        }
        return;
      }

      // 10. Edit single contender (name, film_sub, is_active)
      const patchMatch = method === "PATCH" ? pathname.match(/^\/api\/contenders\/(\d+)$/) : null;
      if (patchMatch) {
        if (!process.env.DATABASE_URL) {
          sendJson(res, 400, { error: "DATABASE_URL is not configured" });
          return;
        }
        const id = Number(patchMatch[1]);
        const body = await readJsonBody<{
          name?: string;
          film_sub?: string;
          is_active?: boolean;
        }>(req);
        const sql = createDbClient();
        try {
          const updated = await sql`
            UPDATE contenders
            SET
              name = COALESCE(${body.name?.trim() || null}, name),
              film_sub = COALESCE(${body.film_sub !== undefined ? body.film_sub.trim() : null}, film_sub),
              is_active = COALESCE(${typeof body.is_active === "boolean" ? body.is_active : null}, is_active)
            WHERE id = ${id}
            RETURNING id, category_id, slug, name, COALESCE(film_sub, '') AS film_sub, is_active
          `;
          if (updated.length === 0) {
            sendJson(res, 404, { error: "Contender not found" });
            return;
          }
          sendJson(res, 200, { ok: true, contender: updated[0] });
        } finally {
          await sql.end();
        }
        return;
      }

      // 11. Merge duplicate contenders transactionally (+ optional markets.json alias)
      if (method === "POST" && pathname === "/api/contenders/merge") {
        if (!process.env.DATABASE_URL) {
          sendJson(res, 400, { error: "DATABASE_URL is not configured" });
          return;
        }
        const body = await readJsonBody<{
          survivorId?: number;
          duplicateIds?: number[];
          newName?: string;
          newSlug?: string;
          newFilmSub?: string;
          addAliases?: boolean;
        }>(req);

        const survivorId = Number(body.survivorId);
        const duplicateIds = (body.duplicateIds ?? [])
          .map(Number)
          .filter((id) => Number.isInteger(id) && id > 0 && id !== survivorId);

        if (!Number.isInteger(survivorId) || survivorId <= 0 || duplicateIds.length === 0) {
          sendJson(res, 400, { error: "Provide survivorId and at least one duplicateId" });
          return;
        }

        const sql = createDbClient();
        try {
          const result = await sql.begin(async (tx) => {
            const rows = await tx.unsafe<
              Array<{
                id: number;
                category_id: number;
                show_slug: string;
                slug: string;
                name: string;
                film_sub: string | null;
              }>
            >(
              `SELECT c.id, c.category_id, s.slug AS show_slug, c.slug, c.name, c.film_sub
               FROM contenders c
               JOIN categories cat ON cat.id = c.category_id
               JOIN award_shows s ON s.id = cat.show_id
               WHERE c.id = ANY($1::int[])`,
              [[survivorId, ...duplicateIds]]
            );

            const survivor = rows.find((r) => r.id === survivorId);
            const duplicates = rows.filter((r) => r.id !== survivorId);
            if (!survivor || duplicates.length === 0) {
              throw new Error("Survivor or duplicates not found");
            }
            if (duplicates.some((d) => d.category_id !== survivor.category_id)) {
              throw new Error("All merged contenders must belong to the same category");
            }

            // Re-point external_mappings, market_snapshots, sportsbook_quotes
            for (const dup of duplicates) {
              await tx.unsafe(
                `UPDATE external_mappings SET contender_id = $1 WHERE contender_id = $2`,
                [survivorId, dup.id]
              );
              await tx.unsafe(
                `UPDATE market_snapshots SET contender_id = $1 WHERE contender_id = $2`,
                [survivorId, dup.id]
              );
              await tx.unsafe(
                `UPDATE sportsbook_quotes SET contender_id = $1 WHERE contender_id = $2`,
                [survivorId, dup.id]
              );
              await tx.unsafe(`DELETE FROM contenders WHERE id = $1`, [dup.id]);
            }

            const finalName = body.newName?.trim() || survivor.name;
            const finalSlug =
              body.newSlug?.trim() && isSafeSlug(body.newSlug.trim())
                ? body.newSlug.trim()
                : body.newName?.trim()
                ? slugify(body.newName.trim()) || survivor.slug
                : survivor.slug;
            const finalFilmSub =
              body.newFilmSub !== undefined ? body.newFilmSub.trim() : survivor.film_sub ?? "";

            await tx.unsafe(
              `UPDATE contenders SET name = $1, slug = $2, film_sub = $3, is_active = TRUE WHERE id = $4`,
              [finalName, finalSlug, finalFilmSub, survivorId]
            );

            return {
              showSlug: survivor.show_slug,
              survivorSlug: finalSlug,
              survivorName: finalName,
              oldSlugs: [
                ...(survivor.slug !== finalSlug ? [survivor.slug] : []),
                ...duplicates.map((d) => d.slug),
              ],
            };
          });

          if (body.addAliases && fs.existsSync(marketsJsonPath)) {
            try {
              const cfg = JSON.parse(fs.readFileSync(marketsJsonPath, "utf8")) as {
                shows?: Record<string, { aliases?: Record<string, unknown> }>;
              };
              const showEntry = cfg.shows?.[result.showSlug];
              if (showEntry) {
                showEntry.aliases = showEntry.aliases ?? {};
                for (const oldSlug of result.oldSlugs) {
                  if (oldSlug && oldSlug !== result.survivorSlug) {
                    showEntry.aliases[oldSlug] = {
                      canonical_slug: result.survivorSlug,
                      canonical_name: result.survivorName,
                    };
                  }
                }
                writeFileAtomic(marketsJsonPath, JSON.stringify(cfg, null, 2) + "\n");
              }
            } catch {
              // Non-fatal if markets.json cannot be updated
            }
          }

          sendJson(res, 200, { ok: true, merged: result });
        } finally {
          await sql.end();
        }
        return;
      }

      // 12. Resolve unmapped outcome (link | promote | ignore)
      const unmappedMatch =
        method === "POST" ? pathname.match(/^\/api\/unmapped\/(\d+)\/resolve$/) : null;
      if (unmappedMatch) {
        if (!process.env.DATABASE_URL) {
          sendJson(res, 400, { error: "DATABASE_URL is not configured" });
          return;
        }
        const unmappedId = Number(unmappedMatch[1]);
        const body = await readJsonBody<{
          action?: "link" | "promote" | "ignore";
          contenderId?: number;
          categoryId?: number;
          name?: string;
          filmSub?: string;
        }>(req);

        const sql = createDbClient();
        try {
          const rows = await sql<
            Array<{
              id: number;
              show_id: number;
              source: string;
              external_id: string;
              external_name: string;
            }>
          >`SELECT id, show_id, source, external_id, external_name FROM unmapped_outcomes WHERE id = ${unmappedId}`;
          const row = rows[0];
          if (!row) {
            sendJson(res, 404, { error: "Unmapped outcome not found" });
            return;
          }

          if (body.action === "ignore") {
            await sql`UPDATE unmapped_outcomes SET resolved = TRUE WHERE id = ${unmappedId}`;
            sendJson(res, 200, { ok: true, action: "ignore" });
            return;
          }

          if (body.action === "link") {
            const contenderId = Number(body.contenderId);
            if (!Number.isInteger(contenderId) || contenderId <= 0) {
              sendJson(res, 400, { error: "Missing contenderId" });
              return;
            }
            await sql`
              INSERT INTO external_mappings (show_id, source, external_id, external_name, contender_id)
              VALUES (${row.show_id}, ${row.source}, ${row.external_id}, ${row.external_name}, ${contenderId})
              ON CONFLICT (show_id, source, external_id)
              DO UPDATE SET contender_id = EXCLUDED.contender_id, external_name = EXCLUDED.external_name
            `;
            await sql`UPDATE unmapped_outcomes SET resolved = TRUE WHERE id = ${unmappedId}`;
            sendJson(res, 200, { ok: true, action: "link", contenderId });
            return;
          }

          if (body.action === "promote") {
            const categoryId = Number(body.categoryId);
            const displayName = (body.name ?? row.external_name).trim();
            const slug = slugify(displayName);
            if (!Number.isInteger(categoryId) || categoryId <= 0 || !slug) {
              sendJson(res, 400, { error: "Missing categoryId or name" });
              return;
            }
            const catRows = await sql<Array<{ is_person_cat: boolean }>>`
              SELECT is_person_cat FROM categories WHERE id = ${categoryId}
            `;
            if (catRows.length === 0) {
              sendJson(res, 404, { error: "Category not found" });
              return;
            }
            const created = await sql<Array<{ id: number }>>`
              INSERT INTO contenders (category_id, slug, name, film_sub, has_pic, is_active)
              VALUES (${categoryId}, ${slug}, ${displayName}, ${(body.filmSub ?? "").trim()}, ${catRows[0]!.is_person_cat}, TRUE)
              ON CONFLICT (category_id, slug)
              DO UPDATE SET name = EXCLUDED.name, is_active = TRUE
              RETURNING id
            `;
            const contenderId = created[0]!.id;
            await sql`
              INSERT INTO external_mappings (show_id, source, external_id, external_name, contender_id)
              VALUES (${row.show_id}, ${row.source}, ${row.external_id}, ${row.external_name}, ${contenderId})
              ON CONFLICT (show_id, source, external_id)
              DO UPDATE SET contender_id = EXCLUDED.contender_id, external_name = EXCLUDED.external_name
            `;
            await sql`UPDATE unmapped_outcomes SET resolved = TRUE WHERE id = ${unmappedId}`;
            sendJson(res, 200, { ok: true, action: "promote", contenderId });
            return;
          }

          sendJson(res, 400, { error: "Invalid action (expected link | promote | ignore)" });
        } finally {
          await sql.end();
        }
        return;
      }

      // 13. One-click Republish static JSON snapshots from Postgres
      if (method === "POST" && pathname === "/api/publish") {
        if (!process.env.DATABASE_URL) {
          sendJson(res, 400, { error: "DATABASE_URL is not configured" });
          return;
        }
        const rawShows = await fetchRawShowsFromPostgres();
        const compiled = compileAllSnapshots(rawShows, new Date(), {
          manifest: loadMediaManifest(manifestPath),
          publicDir,
        });
        writeCompiledSnapshotsToDisk(compiled, path.join(publicDir, "data"));
        sendJson(res, 200, {
          ok: true,
          shows: compiled.showsIndex.shows.length,
          boards: Object.keys(compiled.boards).length,
          nominations: Object.keys(compiled.nominations).length,
        });
        return;
      }

      sendJson(res, 404, { error: `Unknown route: ${method} ${pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: msg });
    }
  });
}

async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const args = process.argv.slice(2);
  const portArg = args.find((a) => a.startsWith("--port="));
  const hostArg = args.find((a) => a.startsWith("--host="));
  const port = Number(portArg ? portArg.slice("--port=".length) : process.env.ADMIN_PORT ?? "4180");
  const host = hostArg ? hostArg.slice("--host=".length) : process.env.ADMIN_HOST ?? "0.0.0.0";

  const server = createAdminServer();
  server.listen(port, host, () => {
    console.log(`[admin] AwardsOdds Admin UI running at http://${host}:${port}`);
    console.log(
      `[admin] Postgres: ${process.env.DATABASE_URL ? "configured" : "not set (files-only mode)"} | TMDB: ${process.env.TMDB_READ_ACCESS_TOKEN ? "configured" : "not set"}`
    );
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[admin] Failed to start:", err);
    process.exit(1);
  });
}
