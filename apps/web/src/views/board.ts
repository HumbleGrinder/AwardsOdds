import type { BoardSnapshot, ShowsIndex } from "@awardsodds/shared";
import { copyBoardToDiscord } from "../lib/clipboard.js";
import { esc } from "../lib/escape.js";
import { getFavoritesCount, onFavoritesChange } from "../lib/favorites.js";
import {
  formatShortCountdown,
  formatSmartAge,
  isSnapshotStale,
} from "../lib/time.js";
import {
  navigate,
  registerRouteCleanup,
  setBoardViewQueryParam,
  type BoardViewMode,
} from "../router.js";
import { renderCinemaView } from "./cinema.js";
import { renderTerminalView } from "./terminal.js";

export function renderBoardPage(
  container: HTMLElement,
  board: BoardSnapshot,
  showsIndex: ShowsIndex,
  initialView: BoardViewMode
): void {
  let activeView: BoardViewMode = initialView;
  document.title = `${board.showName} Odds — awardsodds.com`;

  const now = new Date();
  const countdownPill = formatShortCountdown(board.ceremonyDate, now);
  const ageText = formatSmartAge(board.generatedAt, now);
  const stale = isSnapshotStale(board.generatedAt, board.staleAfterHours, now);
  const exactTooltip = stale
    ? `Snapshot stale (> ${board.staleAfterHours}h): ${board.generatedAt}`
    : `Snapshot generated: ${board.generatedAt}`;

  const enterableShows = showsIndex.shows.filter((s) => s.status !== "upcoming");

  const activeShowSummary = showsIndex.shows.find((s) => s.slug === board.showSlug);
  const showHasNoms = Boolean(activeShowSummary?.hasNominations || board.showSlug === "oscars");
  const nomsTabHtml = showHasNoms
    ? `<a class="seg-btn seg-link" href="/${esc(board.showSlug)}/nominations" data-nav id="viewNomsLink">★ Noms</a>`
    : "";

  container.innerHTML = `
    <div class="page-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <div class="topbar-left">
            <a class="brand" href="/" data-nav id="boardBrandLink">awards odds dot com<span class="cursor-block">▮</span></a>
            <div class="show-switcher">
              <a class="back-shows-link" href="/" data-nav id="backToShowsLink">← shows</a>
              <select class="show-select" id="showSwitcherSelect" aria-label="Switch award show">
                ${enterableShows
                  .map(
                    (s) => `
                      <option value="${esc(s.slug)}" ${s.slug === board.showSlug ? "selected" : ""}>
                        ${esc(s.shortName)}
                      </option>
                    `
                  )
                  .join("")}
              </select>
            </div>
          </div>

          <div class="topbar-center">
            <div class="seg-group" role="tablist" aria-label="Board view switcher">
              <button
                type="button"
                class="seg-btn ${activeView === "cinema" ? "active" : ""}"
                data-board-view="cinema"
                id="viewCinemaBtn"
              >
                Cinema
              </button>
              <button
                type="button"
                class="seg-btn ${activeView === "terminal" ? "active" : ""}"
                data-board-view="terminal"
                id="viewTerminalBtn"
              >
                Terminal
              </button>
              ${nomsTabHtml}
            </div>
          </div>

          <div class="topbar-right">
            <a class="watchlist-nav-pill" href="/favorites" data-nav id="boardWatchlistLink">★ Watchlist <span class="num-tab" data-fav-count>${getFavoritesCount()}</span></a>
            <span class="meta-pill num-tab" id="boardCountdownPill" title="Ceremony: ${esc(board.ceremonyDate)}">${esc(countdownPill)}</span>
            <span class="meta-pill num-tab ${stale ? "stale" : ""}" id="boardAgePill" title="${esc(exactTooltip)}">${esc(ageText)}</span>
            <button type="button" class="goldbtn" id="copyBoardBtn">⧉ copy board</button>
          </div>
        </div>
      </header>

      <main class="wrap">
        <h1 style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);border:0">
          ${esc(board.showName)} Odds Board
        </h1>
        <div id="boardViewport"></div>
      </main>

      <footer class="site-footer">
        Come On You Spurs — imagery via TMDB
      </footer>
    </div>
  `;

  let innerCleanup: (() => void) | null = null;
  const mountActiveVariant = () => {
    if (innerCleanup) {
      innerCleanup();
      innerCleanup = null;
    }
    const viewport = container.querySelector<HTMLElement>("#boardViewport");
    if (!viewport) return;
    if (activeView === "terminal") {
      renderTerminalView(viewport, board);
    } else {
      innerCleanup = renderCinemaView(viewport, board);
    }
  };

  mountActiveVariant();

  const showSelect = container.querySelector<HTMLSelectElement>("#showSwitcherSelect");
  showSelect?.addEventListener("change", () => {
    const nextSlug = showSelect.value;
    if (nextSlug && nextSlug !== board.showSlug) {
      const query = activeView === "terminal" ? "?view=terminal" : "";
      navigate(`/${nextSlug}${query}`);
    }
  });

  container.querySelectorAll<HTMLButtonElement>("button[data-board-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next: BoardViewMode = btn.dataset.boardView === "terminal" ? "terminal" : "cinema";
      if (next === activeView) return;
      activeView = next;
      setBoardViewQueryParam(activeView);
      container.querySelectorAll<HTMLButtonElement>("button[data-board-view]").forEach((b) => {
        b.classList.toggle("active", b.dataset.boardView === activeView);
      });
      mountActiveVariant();
    });
  });

  const copyBtn = container.querySelector<HTMLButtonElement>("#copyBoardBtn");
  copyBtn?.addEventListener("click", () => {
    void copyBoardToDiscord(board, new Date());
  });

  const ageTimer = window.setInterval(() => {
    const pill = container.querySelector<HTMLElement>("#boardAgePill");
    if (!pill) return;
    const tickNow = new Date();
    pill.textContent = formatSmartAge(board.generatedAt, tickNow);
    pill.classList.toggle(
      "stale",
      isSnapshotStale(board.generatedAt, board.staleAfterHours, tickNow)
    );
  }, 30_000);

  const unsubFav = onFavoritesChange((count) => {
    container.querySelectorAll<HTMLElement>("[data-fav-count]").forEach((el) => {
      el.textContent = String(count);
    });
  });

  registerRouteCleanup(() => {
    window.clearInterval(ageTimer);
    unsubFav();
    if (innerCleanup) {
      innerCleanup();
      innerCleanup = null;
    }
  });
}
