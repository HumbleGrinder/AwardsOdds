import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./db.js";

export type MediaStatus = "ok" | "missing_image" | "not_found" | "manual" | "skip";

export interface MediaEntry {
  tmdbId?: number;
  name: string;
  matchedName?: string;
  releaseDate?: string;
  path?: string;
  backdropPath?: string;
  tmdbFilePath?: string;
  tmdbBackdropFilePath?: string;
  status: MediaStatus;
  skip?: boolean;
  fetchedAt?: string;
}

export interface MediaManifest {
  version: number;
  movies: Record<string, MediaEntry>;
  people: Record<string, MediaEntry>;
}

export const DEFAULT_MANIFEST_PATH = path.join(REPO_ROOT, "publisher/media-manifest.json");
export const DEFAULT_WEB_PUBLIC_DIR = path.join(REPO_ROOT, "apps/web/public");

export function createEmptyManifest(): MediaManifest {
  return {
    version: 1,
    movies: {},
    people: {},
  };
}

export function loadMediaManifest(
  manifestPath: string = DEFAULT_MANIFEST_PATH
): MediaManifest {
  if (!fs.existsSync(manifestPath)) {
    return createEmptyManifest();
  }
  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Partial<MediaManifest>;
    return {
      version: typeof raw.version === "number" ? raw.version : 1,
      movies: raw.movies && typeof raw.movies === "object" ? raw.movies : {},
      people: raw.people && typeof raw.people === "object" ? raw.people : {},
    };
  } catch {
    return createEmptyManifest();
  }
}

function sortRecord<T>(rec: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const key of Object.keys(rec).sort()) {
    out[key] = rec[key]!;
  }
  return out;
}

export function saveMediaManifest(
  manifest: MediaManifest,
  manifestPath: string = DEFAULT_MANIFEST_PATH
): void {
  const sorted: MediaManifest = {
    version: manifest.version,
    movies: sortRecord(manifest.movies),
    people: sortRecord(manifest.people),
  };
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  const tmpPath = `${manifestPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(sorted, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, manifestPath);
}

export function publicAssetExists(
  webPath: string | null | undefined,
  publicDir: string = DEFAULT_WEB_PUBLIC_DIR
): boolean {
  if (!webPath) return false;
  if (/^https?:\/\//i.test(webPath)) return true;
  const rel = webPath.replace(/^\/+/, "");
  return fs.existsSync(path.join(publicDir, rel));
}

export interface ResolvedContenderMedia {
  img?: string;
  backdrop?: string;
}

/**
 * Resolves a contender's primary image (`img`) and optional 16:9 `backdrop`
 * using DB columns first, falling back to `publisher/media-manifest.json`.
 * Only emits local `/images/...` paths that actually exist in `apps/web/public`,
 * so nuking `apps/web/public/images/backdrops/` cleanly falls back to 2:3 posters.
 */
export function resolveVerifiedContenderMedia(
  slug: string,
  hasPic: boolean,
  dbImageUrl: string | null | undefined,
  dbBackdropUrl: string | null | undefined,
  manifest: MediaManifest,
  publicDir: string = DEFAULT_WEB_PUBLIC_DIR
): ResolvedContenderMedia {
  const bucket = hasPic ? manifest.people : manifest.movies;
  const entry = bucket[slug];

  const candidateImg = dbImageUrl ?? (entry && !entry.skip ? entry.path : undefined);
  const candidateBackdrop = hasPic
    ? undefined
    : dbBackdropUrl ?? (entry && !entry.skip ? entry.backdropPath : undefined);

  const out: ResolvedContenderMedia = {};
  if (candidateImg && publicAssetExists(candidateImg, publicDir)) {
    out.img = candidateImg;
  }
  if (candidateBackdrop && publicAssetExists(candidateBackdrop, publicDir)) {
    out.backdrop = candidateBackdrop;
  }
  return out;
}
