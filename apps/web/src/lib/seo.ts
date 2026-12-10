import type { BoardSnapshot, NominationsSnapshot, ShowSummary } from "@awardsodds/shared";
import { hasAnyBooks } from "./books.js";
import { esc } from "./escape.js";

function formatSeoPct(p: number): string {
  if (!Number.isFinite(p) || p < 0) return "—";
  if (p === 0) return "0%";
  if (p > 0 && p < 1) return "<1%";
  if (p < 10) return `${p.toFixed(1)}%`;
  return `${Math.round(p)}%`;
}

export interface RouteSeoMeta {
  title: string;
  ogTitle: string;
  description: string;
  url: string;
}

export function buildFavoritesSeo(): RouteSeoMeta {
  return {
    title: "Watchlist — awardsodds.com",
    ogTitle: "★ My Watchlist — awardsodds.com",
    description: "Track your favorite awards contenders and live prediction market movements.",
    url: "https://awardsodds.com/favorites",
  };
}

export function buildShowNominationsSeo(
  slug: string,
  nomBoard: NominationsSnapshot | null,
  summary: ShowSummary | null
): RouteSeoMeta {
  const showName = nomBoard?.showName ?? summary?.name ?? slug;
  const baseUrl = `https://awardsodds.com/${encodeURIComponent(slug)}/nominations`;
  const catCount = nomBoard?.categories.length ?? summary?.categoryCount ?? 8;
  return {
    title: `${showName} Nominations & Slate Builder — awardsodds.com`,
    ogTitle: `🏆 ${showName} — Nomination Odds & Build-Your-Own Slate`,
    description: `Live Polymarket & Kalshi nomination odds across ${catCount} film categories, plus the interactive Oscar Nominations Slate Builder.`,
    url: baseUrl,
  };
}

export function buildShowBoardSeo(
  slug: string,
  board: BoardSnapshot | null,
  summary: ShowSummary | null,
  isTable: boolean = false
): RouteSeoMeta {
  const showName = board?.showName ?? summary?.name ?? slug;
  const baseUrl = `https://awardsodds.com/${encodeURIComponent(slug)}`;
  const booksExist = board ? hasAnyBooks(board) : false;

  if (isTable) {
    const catCount = board?.categories.length ?? summary?.categoryCount ?? 8;
    const matrixLabel = booksExist
      ? "Full Sportsbook & Market Matrix"
      : "Polymarket vs Kalshi Matrix";
    const matrixDesc = booksExist
      ? `Side-by-side Polymarket, Kalshi, FanDuel & DraftKings odds across ${catCount} film categories.`
      : `Side-by-side Polymarket & Kalshi odds across ${catCount} film categories.`;
    return {
      title: `${showName} Full Book Matrix — awardsodds.com`,
      ogTitle: `${showName} — ${matrixLabel}`,
      description: matrixDesc,
      url: `${baseUrl}/table`,
    };
  }

  if (!board) {
    return {
      title: `${showName} Odds — awardsodds.com`,
      ogTitle: `${showName} — Live Market vs Sportsbook Odds`,
      description:
        summary?.subtitle ||
        "Real-money prediction markets vs sportsbooks. Film categories only.",
      url: baseUrl,
    };
  }

  const bestPic =
    board.categories.find((c) => c.slug === "best-picture") ?? board.categories[0];
  const leader = bestPic?.contenders[0];
  const topOutlier = board.outliers[0];

  const parts: string[] = [];
  if (bestPic && leader) {
    parts.push(`${bestPic.name}: ${leader.name} ${formatSeoPct(leader.pct)}`);
  }
  if (topOutlier) {
    parts.push(
      `Top outlier: ${topOutlier.name} ${topOutlier.odds} @ ${topOutlier.book} (${topOutlier.off.toFixed(1)}% off poly)`
    );
  }
  parts.push(`${board.categories.length} film categories tracked.`);

  return {
    title: `${showName} Odds — awardsodds.com`,
    ogTitle: booksExist
      ? `🏆 ${showName} — Market vs Sportsbook Odds`
      : `🏆 ${showName} — Polymarket vs Kalshi Odds`,
    description: parts.join(" — "),
    url: baseUrl,
  };
}

/**
 * Safely injects escaped <title>, <meta name="description">, and OpenGraph tags
 * into static route HTML using function replacers (preventing `$` replacement bugs).
 */
export function injectRouteSeoIntoHtml(baseHtml: string, meta: RouteSeoMeta): string {
  const safeTitle = esc(meta.title);
  const safeOgTitle = esc(meta.ogTitle);
  const safeDesc = esc(meta.description);
  const safeUrl = esc(meta.url);

  return baseHtml
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:title" content="${safeOgTitle}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:url" content="${safeUrl}" />`
    );
}
