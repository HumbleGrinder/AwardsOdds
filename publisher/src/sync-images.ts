import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { createDbClient, REPO_ROOT } from "./db.js";

dns.setDefaultResultOrder("ipv4first");
import {
  DEFAULT_MANIFEST_PATH,
  DEFAULT_WEB_PUBLIC_DIR,
  loadMediaManifest,
  publicAssetExists,
  saveMediaManifest,
  type MediaEntry,
  type MediaManifest,
} from "./media-manifest.js";

const TMDB_API_BASE = "https://api.themoviedb.org/3";
const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p";
const POSTER_SIZE = "w500";
const BACKDROP_SIZE = "w1280";
const PROFILE_SIZE = "w342";

export interface ContenderTarget {
  kind: "movie" | "person";
  slug: string;
  name: string;
  filmSub?: string;
}

export interface TmdbMovieSearchItem {
  id: number;
  title: string;
  original_title?: string;
  release_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  popularity?: number;
}

export interface TmdbPersonSearchItem {
  id: number;
  name: string;
  known_for_department?: string;
  profile_path?: string | null;
  popularity?: number;
}

export interface TmdbImageItem {
  file_path: string;
  iso_639_1: string | null;
  aspect_ratio: number;
  width: number;
  height: number;
  vote_average: number;
  vote_count: number;
}

export interface TmdbMovieImagesResponse {
  id: number;
  posters?: TmdbImageItem[];
  backdrops?: TmdbImageItem[];
}

export interface TmdbPersonImagesResponse {
  id: number;
  profiles?: TmdbImageItem[];
}

export interface SyncOptions {
  token: string;
  dryRun?: boolean;
  force?: boolean;
  retryMissing?: boolean;
  includeBackdrops?: boolean;
  onlySlug?: string;
  manifestPath?: string;
  publicDir?: string;
  delayMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SyncSummary {
  total: number;
  skipped: number;
  synced: number;
  missingImage: number;
  notFound: number;
  backdropsDownloaded: number;
}

function loadDotEnvIfPresent(): void {
  const envPath = path.join(REPO_ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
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

export function normalizeText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function pickBestMovieMatch(
  queryTitle: string,
  candidates: TmdbMovieSearchItem[],
  preferredYears: number[] = [2026, 2027, 2025]
): TmdbMovieSearchItem | null {
  if (candidates.length === 0) return null;
  const normQuery = normalizeText(queryTitle);

  let best: TmdbMovieSearchItem | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const c of candidates) {
    let score = 0;
    const normTitle = normalizeText(c.title ?? "");
    const normOrig = normalizeText(c.original_title ?? "");

    if (normTitle === normQuery || normOrig === normQuery) {
      score += 100;
    } else if (normTitle.startsWith(normQuery) || normQuery.startsWith(normTitle)) {
      score += 45;
    } else if (normTitle.includes(normQuery)) {
      score += 20;
    }

    const yearStr = (c.release_date ?? "").slice(0, 4);
    const year = /^\d{4}$/.test(yearStr) ? Number(yearStr) : null;
    if (year !== null) {
      const idx = preferredYears.indexOf(year);
      if (idx === 0) score += 95;
      else if (idx === 1) score += 85;
      else if (idx === 2) score += 75;
      else if (year >= 2024 && year <= 2028) score += 50;
      else if (year < 2020) score -= 40;
    } else {
      // Unreleased/announced upcoming film without a firm release date yet
      score += 45;
    }

    if (c.poster_path) score += 15;
    if (c.backdrop_path) score += 5;
    score += Math.min(25, Math.log10((c.popularity ?? 0) + 1) * 10);

    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  return best;
}

export function pickBestPersonMatch(
  queryName: string,
  candidates: TmdbPersonSearchItem[]
): TmdbPersonSearchItem | null {
  if (candidates.length === 0) return null;
  const normQuery = normalizeText(queryName);
  const preferredDepts = new Set(["Acting", "Directing", "Writing", "Production"]);

  let best: TmdbPersonSearchItem | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const c of candidates) {
    let score = 0;
    const normName = normalizeText(c.name ?? "");

    if (normName === normQuery) {
      score += 100;
    } else if (normName.includes(normQuery) || normQuery.includes(normName)) {
      score += 40;
    }

    if (c.known_for_department && preferredDepts.has(c.known_for_department)) {
      score += 50;
    }

    if (c.profile_path) score += 25;
    score += Math.min(30, Math.log10((c.popularity ?? 0) + 1) * 12);

    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  return best;
}

export function pickBestPoster(
  posters: TmdbImageItem[] | undefined,
  fallbackPath: string | null | undefined
): string | null {
  if (!posters || posters.length === 0) return fallbackPath ?? null;

  const ranked = [...posters]
    .filter((p) => Boolean(p.file_path))
    .sort((a, b) => {
      const langScore = (iso: string | null) => (iso === "en" ? 2 : iso === null ? 1 : 0);
      const ls = langScore(b.iso_639_1) - langScore(a.iso_639_1);
      if (ls !== 0) return ls;
      if (b.vote_count !== a.vote_count) return b.vote_count - a.vote_count;
      if (b.vote_average !== a.vote_average) return b.vote_average - a.vote_average;
      return b.width - a.width;
    });

  return ranked[0]?.file_path ?? fallbackPath ?? null;
}

export function pickBestBackdrop(
  backdrops: TmdbImageItem[] | undefined,
  fallbackPath: string | null | undefined
): string | null {
  if (!backdrops || backdrops.length === 0) return fallbackPath ?? null;

  const ranked = [...backdrops]
    .filter((b) => Boolean(b.file_path) && b.aspect_ratio >= 1.5)
    .sort((a, b) => {
      // Prefer textless (iso_639_1 === null) backdrops for clean hero stages
      const langScore = (iso: string | null) => (iso === null ? 2 : iso === "en" ? 1 : 0);
      const ls = langScore(b.iso_639_1) - langScore(a.iso_639_1);
      if (ls !== 0) return ls;
      const hiRes = (w: number) => (w >= 1200 ? 1 : 0);
      const hr = hiRes(b.width) - hiRes(a.width);
      if (hr !== 0) return hr;
      if (b.vote_count !== a.vote_count) return b.vote_count - a.vote_count;
      if (b.vote_average !== a.vote_average) return b.vote_average - a.vote_average;
      return b.width - a.width;
    });

  return ranked[0]?.file_path ?? fallbackPath ?? null;
}

export function pickBestProfile(
  profiles: TmdbImageItem[] | undefined,
  fallbackPath: string | null | undefined
): string | null {
  if (fallbackPath) return fallbackPath;
  if (!profiles || profiles.length === 0) return null;

  const ranked = [...profiles]
    .filter((p) => Boolean(p.file_path))
    .sort((a, b) => {
      if (b.vote_count !== a.vote_count) return b.vote_count - a.vote_count;
      if (b.vote_average !== a.vote_average) return b.vote_average - a.vote_average;
      return b.width - a.width;
    });

  return ranked[0]?.file_path ?? null;
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function tmdbJson<T>(
  endpoint: string,
  token: string,
  fetchImpl: typeof fetch
): Promise<T> {
  const url = endpoint.startsWith("http") ? endpoint : `${TMDB_API_BASE}${endpoint}`;
  let lastErr: unknown;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetchImpl(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      });

      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get("retry-after") ?? "1");
        const waitMs = Math.max(500, (Number.isFinite(retryAfter) ? retryAfter : 1) * 1000) * (attempt + 1);
        await sleep(waitMs);
        continue;
      }

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`TMDB HTTP ${res.status} for ${endpoint}: ${body.slice(0, 200)}`);
      }

      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error(`TMDB request failed after retries: ${endpoint}`);
}

async function downloadTmdbImage(
  size: string,
  tmdbFilePath: string,
  destAbsPath: string,
  fetchImpl: typeof fetch
): Promise<void> {
  const url = `${TMDB_IMAGE_BASE}/${size}${tmdbFilePath}`;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetchImpl(url);
      if (res.status === 429 || res.status >= 500) {
        await sleep(750 * (attempt + 1));
        continue;
      }
      if (!res.ok) {
        throw new Error(`TMDB image download HTTP ${res.status} for ${url}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(path.dirname(destAbsPath), { recursive: true });
      const tmpPath = `${destAbsPath}.tmp-${process.pid}`;
      fs.writeFileSync(tmpPath, buf);
      fs.renameSync(tmpPath, destAbsPath);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error(`TMDB image download failed after retries: ${url}`);
}

export function collectContendersFromFiles(repoRoot: string = REPO_ROOT): ContenderTarget[] {
  const movies = new Map<string, ContenderTarget>();
  const people = new Map<string, ContenderTarget>();

  const scanFile = (filePath: string) => {
    if (!fs.existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
        categories?: Array<{
          isPersonCat?: boolean;
          contenders?: Array<{
            slug?: string;
            name?: string;
            pic?: boolean;
            sub?: string;
            filmSub?: string;
          }>;
        }>;
      };
      for (const cat of parsed.categories ?? []) {
        for (const ct of cat.contenders ?? []) {
          if (!ct.slug || !ct.name) continue;
          const isPerson = Boolean(ct.pic ?? cat.isPersonCat);
          if (isPerson) {
            if (!people.has(ct.slug)) {
              people.set(ct.slug, {
                kind: "person",
                slug: ct.slug,
                name: ct.name,
                filmSub: ct.sub ?? ct.filmSub ?? "",
              });
            }
          } else if (!movies.has(ct.slug)) {
            movies.set(ct.slug, {
              kind: "movie",
              slug: ct.slug,
              name: ct.name,
            });
          }
        }
      }
    } catch {
      // Ignore malformed JSON files
    }
  };

  const overridesDir = path.join(repoRoot, "publisher/overrides");
  if (fs.existsSync(overridesDir)) {
    for (const f of fs.readdirSync(overridesDir).filter((n) => n.endsWith(".json"))) {
      scanFile(path.join(overridesDir, f));
    }
  }

  const dataDir = path.join(repoRoot, "apps/web/public/data");
  if (fs.existsSync(dataDir)) {
    for (const entry of fs.readdirSync(dataDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      scanFile(path.join(dataDir, entry.name, "board.json"));
      scanFile(path.join(dataDir, entry.name, "nominations.json"));
    }
  }

  return [
    ...[...movies.values()].sort((a, b) => a.slug.localeCompare(b.slug)),
    ...[...people.values()].sort((a, b) => a.slug.localeCompare(b.slug)),
  ];
}

export async function collectContendersFromPostgres(): Promise<ContenderTarget[]> {
  if (!process.env.DATABASE_URL) return [];
  const sql = createDbClient();
  try {
    const rows = await sql<
      Array<{
        slug: string;
        name: string;
        film_sub: string | null;
        is_person_cat: boolean;
      }>
    >`
      SELECT DISTINCT c.slug, c.name, c.film_sub, cat.is_person_cat
      FROM contenders c
      JOIN categories cat ON cat.id = c.category_id
      WHERE c.is_active = TRUE
      ORDER BY c.slug ASC
    `;
    const seen = new Set<string>();
    const targets: ContenderTarget[] = [];
    for (const r of rows) {
      const key = `${r.is_person_cat ? "person" : "movie"}:${r.slug}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({
        kind: r.is_person_cat ? "person" : "movie",
        slug: r.slug,
        name: r.name,
        filmSub: r.film_sub ?? "",
      });
    }
    return targets;
  } finally {
    await sql.end();
  }
}

export async function syncManifestToPostgres(manifest: MediaManifest): Promise<number> {
  if (!process.env.DATABASE_URL) return 0;
  const sql = createDbClient();
  let updated = 0;
  try {
    for (const [slug, entry] of Object.entries(manifest.movies)) {
      if (entry.skip) continue;
      if (!entry.tmdbId && !entry.path && !entry.backdropPath) continue;
      const res = await sql`
        UPDATE contenders c
        SET
          tmdb_id = COALESCE(${entry.tmdbId ?? null}, c.tmdb_id),
          image_url = COALESCE(${entry.path ?? null}, c.image_url),
          backdrop_url = COALESCE(${entry.backdropPath ?? null}, c.backdrop_url)
        FROM categories cat
        WHERE c.category_id = cat.id
          AND cat.is_person_cat = FALSE
          AND c.slug = ${slug}
      `;
      updated += res.count;
    }

    for (const [slug, entry] of Object.entries(manifest.people)) {
      if (entry.skip) continue;
      if (!entry.tmdbId && !entry.path) continue;
      const res = await sql`
        UPDATE contenders c
        SET
          tmdb_id = COALESCE(${entry.tmdbId ?? null}, c.tmdb_id),
          image_url = COALESCE(${entry.path ?? null}, c.image_url)
        FROM categories cat
        WHERE c.category_id = cat.id
          AND cat.is_person_cat = TRUE
          AND c.slug = ${slug}
      `;
      updated += res.count;
    }
    return updated;
  } finally {
    await sql.end();
  }
}

export async function syncMediaForContenders(
  targets: ContenderTarget[],
  opts: SyncOptions
): Promise<{ manifest: MediaManifest; summary: SyncSummary }> {
  const manifestPath = opts.manifestPath ?? DEFAULT_MANIFEST_PATH;
  const publicDir = opts.publicDir ?? DEFAULT_WEB_PUBLIC_DIR;
  const includeBackdrops = opts.includeBackdrops ?? true;
  const delayMs = opts.delayMs ?? 150;
  const fetchImpl = opts.fetchImpl ?? fetch;

  const manifest = loadMediaManifest(manifestPath);
  const filtered = opts.onlySlug
    ? targets.filter((t) => t.slug === opts.onlySlug)
    : targets;

  const summary: SyncSummary = {
    total: filtered.length,
    skipped: 0,
    synced: 0,
    missingImage: 0,
    notFound: 0,
    backdropsDownloaded: 0,
  };

  for (const target of filtered) {
    const bucket = target.kind === "movie" ? manifest.movies : manifest.people;
    const existing = bucket[target.slug];

    if (existing?.skip) {
      summary.skipped++;
      continue;
    }

    const hasLocalPrimary = publicAssetExists(existing?.path, publicDir);
    const hasLocalBackdrop =
      target.kind !== "movie" ||
      !includeBackdrops ||
      publicAssetExists(existing?.backdropPath, publicDir);

    if (!opts.force && existing?.status === "ok" && hasLocalPrimary && hasLocalBackdrop) {
      summary.skipped++;
      continue;
    }

    if (
      !opts.force &&
      !opts.retryMissing &&
      existing &&
      (existing.status === "missing_image" || existing.status === "not_found")
    ) {
      summary.skipped++;
      continue;
    }

    const nowIso = new Date().toISOString();

    if (target.kind === "movie") {
      let tmdbId = existing?.tmdbId;
      let matchedTitle = existing?.matchedName;
      let releaseDate = existing?.releaseDate;
      let fallbackPoster: string | null | undefined;
      let fallbackBackdrop: string | null | undefined;

      if (!tmdbId) {
        const [search2026, searchAny] = await Promise.all([
          tmdbJson<{ results?: TmdbMovieSearchItem[] }>(
            `/search/movie?query=${encodeURIComponent(target.name)}&primary_release_year=2026&include_adult=false`,
            opts.token,
            fetchImpl
          ),
          tmdbJson<{ results?: TmdbMovieSearchItem[] }>(
            `/search/movie?query=${encodeURIComponent(target.name)}&include_adult=false`,
            opts.token,
            fetchImpl
          ),
        ]);
        await sleep(delayMs);

        const merged = new Map<number, TmdbMovieSearchItem>();
        for (const item of [...(search2026.results ?? []), ...(searchAny.results ?? [])]) {
          if (!merged.has(item.id)) merged.set(item.id, item);
        }

        const best = pickBestMovieMatch(target.name, [...merged.values()]);
        if (!best) {
          bucket[target.slug] = {
            name: target.name,
            status: "not_found",
            fetchedAt: nowIso,
          };
          summary.notFound++;
          console.log(`[images:sync] MOVIE  not_found     ${target.slug} ("${target.name}")`);
          continue;
        }
        tmdbId = best.id;
        matchedTitle = best.title;
        releaseDate = best.release_date;
        fallbackPoster = best.poster_path;
        fallbackBackdrop = best.backdrop_path;
      }

      const images = await tmdbJson<TmdbMovieImagesResponse>(
        `/movie/${tmdbId}/images?include_image_language=en,null`,
        opts.token,
        fetchImpl
      );
      await sleep(delayMs);

      const posterFile = pickBestPoster(images.posters, fallbackPoster);
      const backdropFile = includeBackdrops
        ? pickBestBackdrop(images.backdrops, fallbackBackdrop)
        : null;

      const nextEntry: MediaEntry = {
        tmdbId,
        name: target.name,
        ...(matchedTitle ? { matchedName: matchedTitle } : {}),
        ...(releaseDate ? { releaseDate } : {}),
        status: posterFile || backdropFile ? "ok" : "missing_image",
        fetchedAt: nowIso,
      };

      if (posterFile) {
        const webPath = `/images/movies/${target.slug}.jpg`;
        nextEntry.path = webPath;
        nextEntry.tmdbFilePath = posterFile;
        if (!opts.dryRun) {
          await downloadTmdbImage(
            POSTER_SIZE,
            posterFile,
            path.join(publicDir, "images/movies", `${target.slug}.jpg`),
            fetchImpl
          );
        }
      }

      if (backdropFile) {
        const webBackdropPath = `/images/backdrops/${target.slug}.jpg`;
        nextEntry.backdropPath = webBackdropPath;
        nextEntry.tmdbBackdropFilePath = backdropFile;
        if (!opts.dryRun) {
          await downloadTmdbImage(
            BACKDROP_SIZE,
            backdropFile,
            path.join(publicDir, "images/backdrops", `${target.slug}.jpg`),
            fetchImpl
          );
        }
        summary.backdropsDownloaded++;
      }

      bucket[target.slug] = nextEntry;
      if (nextEntry.status === "ok") {
        summary.synced++;
      } else {
        summary.missingImage++;
      }

      console.log(
        `[images:sync] MOVIE  ${nextEntry.status.padEnd(13)} ${target.slug} -> #${tmdbId} "${matchedTitle ?? target.name}" (${releaseDate ?? "TBA"}) [poster=${posterFile ? "yes" : "no"}, backdrop=${backdropFile ? "yes" : "no"}]`
      );
    } else {
      let tmdbId = existing?.tmdbId;
      let matchedName = existing?.matchedName;
      let fallbackProfile: string | null | undefined;

      if (!tmdbId) {
        const search = await tmdbJson<{ results?: TmdbPersonSearchItem[] }>(
          `/search/person?query=${encodeURIComponent(target.name)}&include_adult=false`,
          opts.token,
          fetchImpl
        );
        await sleep(delayMs);

        const best = pickBestPersonMatch(target.name, search.results ?? []);
        if (!best) {
          bucket[target.slug] = {
            name: target.name,
            status: "not_found",
            fetchedAt: nowIso,
          };
          summary.notFound++;
          console.log(`[images:sync] PERSON not_found     ${target.slug} ("${target.name}")`);
          continue;
        }
        tmdbId = best.id;
        matchedName = best.name;
        fallbackProfile = best.profile_path;
      }

      let profileFile = fallbackProfile ?? null;
      if (!profileFile) {
        const images = await tmdbJson<TmdbPersonImagesResponse>(
          `/person/${tmdbId}/images`,
          opts.token,
          fetchImpl
        );
        await sleep(delayMs);
        profileFile = pickBestProfile(images.profiles, null);
      }

      const nextEntry: MediaEntry = {
        tmdbId,
        name: target.name,
        ...(matchedName ? { matchedName } : {}),
        status: profileFile ? "ok" : "missing_image",
        fetchedAt: nowIso,
      };

      if (profileFile) {
        const webPath = `/images/people/${target.slug}.jpg`;
        nextEntry.path = webPath;
        nextEntry.tmdbFilePath = profileFile;
        if (!opts.dryRun) {
          await downloadTmdbImage(
            PROFILE_SIZE,
            profileFile,
            path.join(publicDir, "images/people", `${target.slug}.jpg`),
            fetchImpl
          );
        }
        summary.synced++;
      } else {
        summary.missingImage++;
      }

      bucket[target.slug] = nextEntry;
      console.log(
        `[images:sync] PERSON ${nextEntry.status.padEnd(13)} ${target.slug} -> #${tmdbId} "${matchedName ?? target.name}" [headshot=${profileFile ? "yes" : "no"}]`
      );
    }
  }

  if (!opts.dryRun) {
    saveMediaManifest(manifest, manifestPath);
  }

  return { manifest, summary };
}

function mergeTargets(lists: ContenderTarget[][]): ContenderTarget[] {
  const byKey = new Map<string, ContenderTarget>();
  for (const list of lists) {
    for (const item of list) {
      const key = `${item.kind}:${item.slug}`;
      if (!byKey.has(key)) byKey.set(key, item);
    }
  }
  return [...byKey.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind.localeCompare(b.kind);
    return a.slug.localeCompare(b.slug);
  });
}

async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const force = args.includes("--force");
  const retryMissing = args.includes("--retry-missing");
  const includeBackdrops = args.includes("--with-backdrops") && !args.includes("--no-backdrops");
  const dbOnly = args.includes("--db-only");
  const onlyArg = args.find((a) => a.startsWith("--only="));
  const onlySlug = onlyArg ? onlyArg.slice("--only=".length).trim() : undefined;

  if (dbOnly) {
    if (!process.env.DATABASE_URL) {
      console.error("[images:sync] --db-only requires DATABASE_URL to be set.");
      process.exit(1);
    }
    const manifest = loadMediaManifest();
    const updated = await syncManifestToPostgres(manifest);
    console.log(`[images:sync] Synced manifest to Postgres (${updated} contender rows updated).`);
    return;
  }

  const token = process.env.TMDB_READ_ACCESS_TOKEN?.trim();
  if (!token) {
    console.error(
      "[images:sync] Missing TMDB_READ_ACCESS_TOKEN.\n" +
        "Set it in your environment or .env file:\n" +
        "  TMDB_READ_ACCESS_TOKEN=eyJ... pnpm images:sync"
    );
    process.exit(1);
  }

  const fileTargets = collectContendersFromFiles(REPO_ROOT);
  let dbTargets: ContenderTarget[] = [];
  if (process.env.DATABASE_URL) {
    try {
      dbTargets = await collectContendersFromPostgres();
    } catch (err) {
      console.warn(
        "[images:sync] Could not read Postgres contenders (continuing with local files):",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  const targets = mergeTargets([fileTargets, dbTargets]);
  console.log(
    `[images:sync] Found ${targets.length} unique contenders (${targets.filter((t) => t.kind === "movie").length} movies, ${targets.filter((t) => t.kind === "person").length} people)${dryRun ? " [DRY RUN]" : ""}.`
  );

  const { manifest, summary } = await syncMediaForContenders(targets, {
    token,
    dryRun,
    force,
    retryMissing,
    includeBackdrops,
    onlySlug,
  });

  console.log(
    `[images:sync] Done: synced=${summary.synced}, skipped=${summary.skipped}, missing_image=${summary.missingImage}, not_found=${summary.notFound}, backdrops=${summary.backdropsDownloaded}`
  );

  if (!dryRun && process.env.DATABASE_URL) {
    try {
      const updated = await syncManifestToPostgres(manifest);
      console.log(`[images:sync] Backfilled ${updated} Postgres contender rows.`);
    } catch (err) {
      console.warn(
        "[images:sync] Postgres backfill skipped:",
        err instanceof Error ? err.message : String(err)
      );
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[images:sync] Failed:", err);
    process.exit(1);
  });
}
