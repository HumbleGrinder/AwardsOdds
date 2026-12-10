import {
  formatPctSummary,
  type BoardSnapshot,
  type CategoryBoard,
  type ContenderItem,
  type ShowsIndex,
} from "@awardsodds/shared";
import { renderExchangeSplitsHtml } from "../lib/books.js";
import { esc } from "../lib/escape.js";
import {
  getFavorites,
  onFavoritesChange,
  removeFavorite,
  type FavoriteEntry,
} from "../lib/favorites.js";
import { renderMiniAvatar } from "../lib/portrait.js";
import { openChartModal } from "../modal/chart.js";
import { registerRouteCleanup } from "../router.js";
import { formatChgBadge } from "./cinema.js";

interface ResolvedFavorite {
  entry: FavoriteEntry;
  board: BoardSnapshot | null;
  category: CategoryBoard | null;
  contender: ContenderItem | null;
}

export function renderFavoritesPage(
  container: HTMLElement,
  showsIndex: ShowsIndex,
  boardsByShow: Map<string, BoardSnapshot>
): void {
  document.title = "Watchlist — awardsodds.com";
  let showFilter = "all";

  const render = () => {
    const entries = getFavorites();
    const resolved: ResolvedFavorite[] = entries.map((entry) => {
      const board = boardsByShow.get(entry.showSlug) ?? null;
      const category = board?.categories.find((c) => c.slug === entry.catSlug) ?? null;
      const contender =
        category?.contenders.find(
          (c) => c.slug === entry.contenderSlug || c.id === entry.contenderId
        ) ?? null;
      return { entry, board, category, contender };
    });

    const visible =
      showFilter === "all"
        ? resolved
        : resolved.filter((r) => r.entry.showSlug === showFilter);

    const liveShows = showsIndex.shows.filter((s) => s.status !== "upcoming");

    container.innerHTML = `
      <div class="page-shell">
        <header class="topbar">
          <div class="topbar-inner">
            <div class="topbar-left">
              <a class="brand" href="/" data-nav>awards odds dot com<span class="cursor-block">▮</span></a>
              <a class="back-shows-link" href="/" data-nav>← shows</a>
            </div>
            <div class="topbar-right">
              <span class="watchlist-nav-pill is-active">★ Watchlist <span class="num-tab">${entries.length}</span></span>
            </div>
          </div>
        </header>

        <main class="wrap">
          <div class="fav-page-head">
            <div>
              <h1 class="fav-page-title">★ Watchlist</h1>
              <p class="fav-page-sub">Saved locally in your browser — click any card for the full chart</p>
            </div>
            <div class="filter-rail" style="margin:0">
              <button type="button" class="filter-chip ${showFilter === "all" ? "active" : ""}" data-fav-show="all">All (${entries.length})</button>
              ${liveShows
                .map((s) => {
                  const cnt = entries.filter((e) => e.showSlug === s.slug).length;
                  return `<button type="button" class="filter-chip ${showFilter === s.slug ? "active" : ""}" data-fav-show="${esc(s.slug)}">${esc(s.shortName)} (${cnt})</button>`;
                })
                .join("")}
            </div>
          </div>

          ${
            visible.length === 0
              ? `
                <div class="fav-empty">
                  <div class="fav-empty-title">No watchlisted lines yet</div>
                  <p class="fav-empty-desc">
                    Open any contender's chart on Critics Choice, Golden Globes, or Oscars and tap
                    <strong>☆ Watchlist</strong> to pin it to your board.
                  </p>
                  <div class="fav-empty-links">
                    <a class="goldbtn" href="/oscars" data-nav>▶ Oscars Board</a>
                    <a class="goldbtn" href="/golden-globes" data-nav>▶ Golden Globes</a>
                    <a class="goldbtn" href="/critics-choice" data-nav>▶ Critics Choice</a>
                  </div>
                </div>
              `
              : `
                <section class="fav-grid" aria-label="Watchlisted contenders">
                  ${visible
                    .map(({ entry, contender }, idx) => {
                      const pct = contender?.pct ?? null;
                      const chgVal = contender?.chg ?? 0;
                      const chg = formatChgBadge(chgVal);
                      const dirCls =
                        chgVal >= 0.05 ? "is-up" : chgVal <= -0.05 ? "is-down" : "";
                      const splits = contender
                        ? renderExchangeSplitsHtml(contender.poly, contender.kalshi)
                        : "";
                      const showCls =
                        entry.showSlug === "critics-choice"
                          ? "cc"
                          : entry.showSlug === "golden-globes"
                          ? "gg"
                          : "";

                      return `
                        <article class="fav-card ${dirCls}" data-fav-open="${esc(entry.key)}">
                          <button
                            type="button"
                            class="fav-remove"
                            data-fav-remove="${esc(entry.key)}"
                            aria-label="Remove ${esc(entry.name)} from Watchlist"
                            title="Remove from Watchlist"
                          >
                            ×
                          </button>
                          <div class="fav-card-top">
                            ${renderMiniAvatar(
                              entry.name,
                              entry.pic,
                              entry.contenderId || idx,
                              contender?.img ?? entry.img
                            )}
                            <div class="fav-card-meta">
                              <div class="fav-card-tags">
                                <span class="fav-show-tag ${showCls}">${esc(entry.showShortName)}</span>
                                <span class="fav-cat-tag">${esc(entry.catName)}</span>
                              </div>
                              <h2 class="fav-card-name">${esc(entry.name)}</h2>
                              ${entry.sub ? `<div class="fav-card-sub">${esc(entry.sub)}</div>` : ""}
                            </div>
                          </div>

                          <div class="fav-card-mid num-tab">
                            <span class="fav-card-pct">${pct !== null ? esc(formatPctSummary(pct)) : "—"}</span>
                            <span class="fav-card-chg ${chg.cls}">${esc(chg.text)}</span>
                          </div>

                          <div class="fav-card-foot">
                            <div>${splits}</div>
                            <span class="fav-tap-hint">tap for chart</span>
                          </div>
                        </article>
                      `;
                    })
                    .join("")}
                </section>
              `
          }
        </main>

        <footer class="site-footer">
          Come On You Spurs — imagery via TMDB
        </footer>
      </div>
    `;

    container.querySelectorAll<HTMLButtonElement>("[data-fav-show]").forEach((btn) => {
      btn.addEventListener("click", () => {
        showFilter = btn.dataset.favShow ?? "all";
        render();
      });
    });

    container.querySelectorAll<HTMLButtonElement>("[data-fav-remove]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const key = btn.dataset.favRemove;
        if (key) removeFavorite(key);
      });
    });

    container.querySelectorAll<HTMLElement>("[data-fav-open]").forEach((card) => {
      card.addEventListener("click", () => {
        const key = card.dataset.favOpen;
        const match = resolved.find((r) => r.entry.key === key);
        if (match?.board && match.category && match.contender) {
          void openChartModal({
            showSlug: match.board.showSlug,
            showShortName: match.board.showShortName,
            category: match.category,
            contenderId: match.contender.id,
          });
        }
      });
    });
  };

  render();
  const unsub = onFavoritesChange(() => render());
  registerRouteCleanup(unsub);
}
