import {
  formatPctTable,
  pctToAm,
  type BoardSnapshot,
  type ShowsIndex,
} from "@awardsodds/shared";
import { badge } from "../lib/books.js";
import { copyBoardToDiscord } from "../lib/clipboard.js";
import { esc } from "../lib/escape.js";
import { formatShortCountdown, formatSmartAge } from "../lib/time.js";
import { openChartModal } from "../modal/chart.js";
import { navigate } from "../router.js";
import { formatChgBadge } from "./cinema.js";
import type { TerminalOddsMode } from "./terminal.js";

const PRIORITY_BOOKS = [
  "FanDuel",
  "DraftKings",
  "BetMGM",
  "theScore",
  "BetOnline",
  "PointsBet",
  "Betano",
  "Kambi",
  "Bookmaker",
];

export function collectBoardBooks(board: BoardSnapshot): string[] {
  const present = new Set<string>();
  for (const cat of board.categories) {
    for (const c of cat.contenders) {
      for (const b of c.allBooks ?? []) present.add(b.book);
      if (c.best) present.add(c.best.book);
      if (c.second) present.add(c.second.book);
    }
  }
  if (present.size === 0) {
    return [];
  }

  const ordered = PRIORITY_BOOKS.filter((b) => present.has(b));
  for (const b of Array.from(present).sort((a, b) => a.localeCompare(b))) {
    if (!ordered.includes(b)) ordered.push(b);
  }
  return ordered;
}

export function renderFullTablePage(
  container: HTMLElement,
  board: BoardSnapshot,
  showsIndex: ShowsIndex
): void {
  const booksList = collectBoardBooks(board);
  const booksExist = booksList.length > 0;
  document.title = `${board.showName} · ${booksExist ? "Full Book Matrix" : "Market Matrix"} · awardsodds.com`;

  let mode: TerminalOddsMode = booksExist ? "american" : "pct";
  let catFilter = "all";
  const enterableShows = showsIndex.shows.filter((s) => s.status !== "upcoming");
  const now = new Date();

  const renderBody = (): string => {
    const visibleCats =
      catFilter === "all"
        ? board.categories
        : board.categories.filter((c) => c.slug === catFilter);

    return visibleCats
      .map((cat) => {
        const rows = cat.contenders
          .map((c, idx) => {
            const chg = formatChgBadge(c.chg);
            const offerMap = new Map(
              (c.allBooks ?? [c.best, c.second].filter(Boolean)).map((o) => [o!.book, o!])
            );

            const diff =
              !booksExist && c.poly !== null && c.kalshi !== null
                ? c.poly - c.kalshi
                : 0;
            const polyHigher = !booksExist && c.poly !== null && c.kalshi !== null && diff >= 1.0;
            const kalshiHigher = !booksExist && c.poly !== null && c.kalshi !== null && diff <= -1.0;

            const polyText =
              c.poly === null
                ? `<span class="muted-dash">—</span>`
                : mode === "pct"
                ? esc(formatPctTable(c.poly))
                : esc(pctToAm(c.poly));
            const polyDisplay =
              polyHigher && !polyText.includes("muted-dash")
                ? `<span class="odd-hi">${polyText}</span>`
                : polyText;

            const kalshiText =
              c.kalshi === null
                ? `<span class="muted-dash">—</span>`
                : mode === "pct"
                ? esc(formatPctTable(c.kalshi))
                : esc(pctToAm(c.kalshi));
            const kalshiDisplay =
              kalshiHigher && !kalshiText.includes("muted-dash")
                ? `<span class="odd-hi">${kalshiText}</span>`
                : kalshiText;

            const bookCells = booksList
              .map((bookName) => {
                const offer = offerMap.get(bookName);
                if (!offer) {
                  return `<td class="num"><span class="muted-dash">—</span></td>`;
                }
                const isBest = c.best?.book === bookName;
                const valText = mode === "pct" ? formatPctTable(offer.imp) : offer.odds;
                return `<td class="num ${isBest ? "matrix-best-cell" : ""}">${esc(valText)}</td>`;
              })
              .join("");

            return `
              <tr data-matrix-cat="${esc(cat.slug)}" data-matrix-cid="${c.id}">
                <td class="td-rank">${idx + 1}</td>
                <td>
                  <strong>${esc(c.name)}</strong>
                  ${c.sub ? `<span style="color:var(--mut);font-size:16px"> · ${esc(c.sub)}</span>` : ""}
                </td>
                <td class="num ${chg.cls}">${esc(chg.text)}</td>
                <td class="num" style="color:var(--cyan)">${polyDisplay}</td>
                <td class="num" style="color:var(--lav)">${kalshiDisplay}</td>
                ${bookCells}
              </tr>
            `;
          })
          .join("");

        return `
          <section style="margin-bottom:28px">
            <div class="term-cat-head">
              <h2 class="term-cat-title">${esc(cat.name)}</h2>
              <span style="color:var(--mut);font-size:17px">${esc(cat.sub)}</span>
            </div>
            <div class="matrix-scroll">
              <table class="matrix-table ${booksExist ? "" : "no-books"}">
                <thead>
                  <tr>
                    <th style="width:36px">#</th>
                    <th>contender</th>
                    <th class="num">24h</th>
                    <th class="num">${badge("Polymarket")} poly</th>
                    <th class="num">${badge("Kalshi")} kalshi</th>
                    ${booksList.map((b) => `<th class="num">${badge(b)}</th>`).join("")}
                  </tr>
                </thead>
                <tbody>
                  ${rows}
                </tbody>
              </table>
            </div>
          </section>
        `;
      })
      .join("");
  };

  const matrixHeading = booksExist
    ? `${esc(board.showName)} — FULL BOOK MATRIX`
    : `${esc(board.showName)} — MARKET MATRIX`;
  const matrixSub = booksExist
    ? "Every active book quote vs prediction markets — tap any row for chart"
    : "Polymarket vs Kalshi across all categories — tap any row for chart";
  const footerNote = booksExist
    ? "Highlighted cells = best active market payout"
    : "Sportsbook columns appear automatically once quotes go live";

  container.innerHTML = `
    <div class="page-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <div class="topbar-left">
            <a class="brand" href="/" data-nav>awards odds dot com<span class="cursor-block">▮</span></a>
            <div class="show-switcher">
              <a class="back-shows-link" href="/${esc(board.showSlug)}" data-nav id="backToShowBoard">← ${esc(board.showShortName.toLowerCase())}</a>
              <select class="show-select" id="matrixShowSelect" aria-label="Switch award show matrix">
                ${enterableShows
                  .map(
                    (s) => `
                      <option value="${esc(s.slug)}" ${s.slug === board.showSlug ? "selected" : ""}>
                        ${esc(s.shortName)} Matrix
                      </option>
                    `
                  )
                  .join("")}
              </select>
            </div>
          </div>

          <div class="topbar-right">
            <a class="watchlist-nav-pill" href="/favorites" data-nav>★ Watchlist</a>
            <span class="meta-pill num-tab">${esc(formatShortCountdown(board.ceremonyDate, now))}</span>
            <span class="meta-pill num-tab">${esc(formatSmartAge(board.generatedAt, now))}</span>
            <button type="button" class="goldbtn" id="matrixCopyBtn">⧉ copy board</button>
          </div>
        </div>
      </header>

      <main class="wrap">
        <div class="term-ctrl-bar">
          <div>
            <h1 style="margin:0;font-family:Silkscreen,monospace;font-size:18px;color:var(--txt)">
              ${matrixHeading}
            </h1>
            <div style="color:var(--mut);font-size:13px;margin-top:4px">${matrixSub}</div>
          </div>
          <div class="seg-group" role="group" aria-label="Matrix odds format">
            <button type="button" class="seg-btn ${mode === "pct" ? "active" : ""}" data-matrix-mode="pct">%</button>
            <button type="button" class="seg-btn ${mode === "american" ? "active" : ""}" data-matrix-mode="american">American</button>
          </div>
        </div>

        <div class="filter-rail" id="matrixFilterRail">
          <button type="button" class="filter-chip active" data-cat-filter="all">All (${board.categories.length})</button>
          ${board.categories
            .map(
              (c) =>
                `<button type="button" class="filter-chip" data-cat-filter="${esc(c.slug)}">${esc(c.shortName)}</button>`
            )
            .join("")}
        </div>

        <div id="matrixTablesRoot">
          ${renderBody()}
        </div>

        <div class="board-footer-bar">
          <a class="full-table-link" href="/${esc(board.showSlug)}" data-nav>← Back to ${esc(board.showShortName)} board</a>
          <span style="color:var(--mut)">${footerNote}</span>
        </div>
      </main>

      <footer class="site-footer">
        Come On You Spurs — imagery via TMDB
      </footer>
    </div>
  `;

  const matrixShowSelect = container.querySelector<HTMLSelectElement>("#matrixShowSelect");
  matrixShowSelect?.addEventListener("change", () => {
    if (matrixShowSelect.value && matrixShowSelect.value !== board.showSlug) {
      navigate(`/${matrixShowSelect.value}/table`);
    }
  });

  container.querySelector<HTMLButtonElement>("#matrixCopyBtn")?.addEventListener("click", () => {
    void copyBoardToDiscord(board, new Date());
  });

  container.querySelectorAll<HTMLButtonElement>("button[data-matrix-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next: TerminalOddsMode = btn.dataset.matrixMode === "pct" ? "pct" : "american";
      if (next === mode) return;
      mode = next;
      container.querySelectorAll<HTMLButtonElement>("button[data-matrix-mode]").forEach((b) => {
        b.classList.toggle("active", b.dataset.matrixMode === mode);
      });
      const root = container.querySelector<HTMLElement>("#matrixTablesRoot");
      if (root) root.innerHTML = renderBody();
    });
  });

  container.querySelectorAll<HTMLButtonElement>("button[data-cat-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.catFilter ?? "all";
      if (next === catFilter) return;
      catFilter = next;
      container.querySelectorAll<HTMLButtonElement>("button[data-cat-filter]").forEach((b) => {
        b.classList.toggle("active", b.dataset.catFilter === catFilter);
      });
      const root = container.querySelector<HTMLElement>("#matrixTablesRoot");
      if (root) root.innerHTML = renderBody();
    });
  });

  container.addEventListener("click", (ev) => {
    const row = (ev.target as HTMLElement | null)?.closest<HTMLElement>("tr[data-matrix-cat]");
    if (!row) return;
    const catSlug = row.dataset.matrixCat!;
    const cid = Number(row.dataset.matrixCid ?? "0");
    const cat = board.categories.find((c) => c.slug === catSlug);
    if (cat) {
      void openChartModal({
        showSlug: board.showSlug,
        showShortName: board.showShortName,
        category: cat,
        contenderId: cid,
      });
    }
  });
}
