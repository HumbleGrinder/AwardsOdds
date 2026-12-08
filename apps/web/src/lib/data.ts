import {
  BoardSnapshotSchema,
  CategoryHistorySchema,
  NominationsSnapshotSchema,
  ShowsIndexSchema,
  type BoardSnapshot,
  type CategoryHistory,
  type NominationsSnapshot,
  type ShowsIndex,
} from "@awardsodds/shared";

/**
 * Execution Rule 5:
 * The browser frontend ONLY fetches static JSON snapshots (`/data/shows.json`,
 * `/data/{show}/board.json`, `/data/{show}/nominations.json`, `/data/{show}/history/{cat}.json`)
 * and NEVER calls exchanges, sportsbooks, or Postgres directly.
 */

let showsCache: ShowsIndex | null = null;
const boardCache = new Map<string, BoardSnapshot>();
const nominationsCache = new Map<string, NominationsSnapshot>();
const historyCache = new Map<string, CategoryHistory>();

export async function fetchShowsIndex(): Promise<ShowsIndex> {
  if (showsCache) return showsCache;
  const res = await fetch("/data/shows.json", { cache: "no-cache" });
  if (!res.ok) {
    throw new Error(`Failed to load /data/shows.json (HTTP ${res.status})`);
  }
  const raw: unknown = await res.json();
  const parsed = ShowsIndexSchema.parse(raw);
  showsCache = parsed;
  return parsed;
}

export async function fetchBoardSnapshot(showSlug: string): Promise<BoardSnapshot> {
  const cached = boardCache.get(showSlug);
  if (cached) return cached;

  const safeSlug = encodeURIComponent(showSlug);
  const res = await fetch(`/data/${safeSlug}/board.json`, { cache: "no-cache" });
  if (!res.ok) {
    throw new Error(`Board snapshot not found for '${showSlug}' (HTTP ${res.status})`);
  }
  const raw: unknown = await res.json();
  const parsed = BoardSnapshotSchema.parse(raw);
  boardCache.set(showSlug, parsed);
  return parsed;
}

export async function fetchNominationsSnapshot(showSlug: string): Promise<NominationsSnapshot> {
  const cached = nominationsCache.get(showSlug);
  if (cached) return cached;

  const safeSlug = encodeURIComponent(showSlug);
  const res = await fetch(`/data/${safeSlug}/nominations.json`, { cache: "no-cache" });
  if (!res.ok) {
    throw new Error(`Nominations snapshot not found for '${showSlug}' (HTTP ${res.status})`);
  }
  const raw: unknown = await res.json();
  const parsed = NominationsSnapshotSchema.parse(raw);
  nominationsCache.set(showSlug, parsed);
  return parsed;
}

export async function fetchCategoryHistory(
  showSlug: string,
  categorySlug: string
): Promise<CategoryHistory> {
  const key = `${showSlug}::${categorySlug}`;
  const cached = historyCache.get(key);
  if (cached) return cached;

  const res = await fetch(
    `/data/${encodeURIComponent(showSlug)}/history/${encodeURIComponent(categorySlug)}.json`,
    { cache: "no-cache" }
  );
  if (!res.ok) {
    throw new Error(
      `History snapshot not found for '${showSlug}/${categorySlug}' (HTTP ${res.status})`
    );
  }
  const raw: unknown = await res.json();
  const parsed = CategoryHistorySchema.parse(raw);
  historyCache.set(key, parsed);
  return parsed;
}
