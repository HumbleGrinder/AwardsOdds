import type { BoardSnapshot } from "@awardsodds/shared";
import { esc } from "./escape.js";

export interface BookStyle {
  a: string; // Badge abbreviation
  c: string; // Background hex
  t: string; // Text hex
}

export const BOOKS: Record<string, BookStyle> = {
  "FanDuel":    { a: "FD",  c: "#2b8cff", t: "#fff" },
  "DraftKings": { a: "DK",  c: "#3ecf4e", t: "#0b0b0d" },
  "BetMGM":     { a: "MGM", c: "#c9a227", t: "#141414" },
  "theScore":   { a: "SCR", c: "#e53935", t: "#fff" },
  "BetOnline":  { a: "BOL", c: "#9aa0a6", t: "#141414" },
  "PointsBet":  { a: "PB",  c: "#ffdd00", t: "#141414" },
  "Betano":     { a: "BET", c: "#ff6a00", t: "#fff" },
  "Kambi":      { a: "KAM", c: "#e8e8ee", t: "#141414" },
  "Bookmaker":  { a: "BM",  c: "#8b3dff", t: "#fff" },
  "Polymarket": { a: "P",   c: "#4c82fb", t: "#fff" },
  "Kalshi":     { a: "K",   c: "#00d084", t: "#0b0b0d" },
};

export function getBookStyle(book: string): BookStyle {
  return (
    BOOKS[book] ?? {
      a: book.slice(0, 3).toUpperCase(),
      c: "#555",
      t: "#fff",
    }
  );
}

export function badge(book: string): string {
  const s = getBookStyle(book);
  return `<span class="b-badge" style="background:${esc(s.c)};color:${esc(s.t)}" title="${esc(book)}">${esc(s.a)}</span>`;
}

export function hasAnyBooks(board: BoardSnapshot): boolean {
  for (const cat of board.categories) {
    for (const c of cat.contenders) {
      if (c.best !== null || c.second !== null || (c.allBooks?.length ?? 0) > 0) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Renders blue pixel P square + blue % and green pixel K square + green % (no slash).
 */
export function renderExchangeSplitsHtml(
  poly: number | null | undefined,
  kalshi: number | null | undefined
): string {
  const parts: string[] = [];
  if (poly !== null && poly !== undefined && Number.isFinite(poly)) {
    const pText = poly > 0 && poly < 1 ? `${poly.toFixed(1)}%` : `${Math.round(poly)}%`;
    parts.push(
      `<span class="split-p"><span class="xbadge p" title="Polymarket">P</span>${esc(pText)}</span>`
    );
  }
  if (kalshi !== null && kalshi !== undefined && Number.isFinite(kalshi)) {
    const kText = kalshi > 0 && kalshi < 1 ? `${kalshi.toFixed(1)}%` : `${Math.round(kalshi)}%`;
    parts.push(
      `<span class="split-k"><span class="xbadge k" title="Kalshi">K</span>${esc(kText)}</span>`
    );
  }
  if (parts.length === 0) return "";
  return `<span class="split-pair num-tab">${parts.join("")}</span>`;
}

