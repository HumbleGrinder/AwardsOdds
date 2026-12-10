export interface FavoriteEntry {
  key: string;
  showSlug: string;
  showShortName: string;
  catSlug: string;
  catName: string;
  contenderId: number;
  contenderSlug: string;
  name: string;
  sub: string;
  pic: boolean;
  img?: string;
}

const STORAGE_KEY = "awardsodds_favorites_v1";
const FAV_EVENT = "awardsodds:favorites";

export function makeFavKey(
  showSlug: string,
  catSlug: string,
  contenderSlug: string
): string {
  return `${showSlug}:${catSlug}:${contenderSlug}`;
}

export function getFavorites(): FavoriteEntry[] {
  if (typeof window === "undefined" || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is FavoriteEntry =>
        Boolean(x) &&
        typeof x === "object" &&
        typeof (x as FavoriteEntry).key === "string" &&
        typeof (x as FavoriteEntry).showSlug === "string" &&
        typeof (x as FavoriteEntry).catSlug === "string"
    );
  } catch {
    return [];
  }
}

function saveFavorites(list: FavoriteEntry[]): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore quota / privacy mode storage errors
  }
  window.dispatchEvent(new CustomEvent(FAV_EVENT, { detail: { count: list.length } }));
}

export function getFavoritesCount(): number {
  return getFavorites().length;
}

export function isFavorite(key: string): boolean {
  return getFavorites().some((f) => f.key === key);
}

export function toggleFavorite(entry: FavoriteEntry): boolean {
  const list = getFavorites();
  const idx = list.findIndex((f) => f.key === entry.key);
  if (idx >= 0) {
    list.splice(idx, 1);
    saveFavorites(list);
    return false;
  }
  list.unshift(entry);
  saveFavorites(list);
  return true;
}

export function removeFavorite(key: string): void {
  const list = getFavorites().filter((f) => f.key !== key);
  saveFavorites(list);
}

export function onFavoritesChange(cb: (count: number) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => cb(getFavoritesCount());
  window.addEventListener(FAV_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(FAV_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}
