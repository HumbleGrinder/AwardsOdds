import {
  formatPctSummary,
  formatPctTable,
  pctToAm,
  type BoardSnapshot,
  type BookOffer,
} from "@awardsodds/shared";
import { badge, hasAnyBooks } from "../lib/books.js";
import { esc } from "../lib/escape.js";
import { openChartModal } from "../modal/chart.js";
import { formatChgBadge, renderOutliersSection } from "./cinema.js";

export type TerminalOddsMode = "pct" | "american";

function formatMarketCell(
  val: number | null,
  mode: TerminalOddsMode,
  isHighlighted: boolean = false
): string {
  if (val === null || !Number.isFinite(val)) {
    return `<span class="muted-dash">—</span>`;
  }
  const raw =
    mode === "american"
      ? (() => {
          const am = pctToAm(val);
          return am === "—" ? `<span class="muted-dash">—</span>` : esc(am);
        })()
      : esc(formatPctTable(val));
  if (raw.includes("muted-dash")) return raw;
  return isHighlighted ? `<span class="odd-hi">${raw}</span>` : raw;
}

function formatBookPill(
  offer: BookOffer | null,
  mode: TerminalOddsMode,
  isPrimaryLeaderBest: boolean
): string {
  if (!offer) {
    return `<span class="muted-dash">—</span>`;
  }
  const priceText = mode === "pct" ? formatPctSummary(offer.imp) : offer.odds;
  const cls = isPrimaryLeaderBest ? "tpill best" : "tpill";
  return `<span class="${cls}">${badge(offer.book)} <span>${esc(priceText)}</span></span>`;
}

export function renderTerminalTablesHtml(
  board: BoardSnapshot,
  mode: TerminalOddsMode
): string {
  const booksExist = hasAnyBooks(board);

  return board.categories
    .map((cat) => {
      const rowsHtml = cat.contenders
        .map((c, idx) => {
          const isLeader = idx === 0;
          const chg = formatChgBadge(c.chg);
          const barWidth = Math.max(2, Math.min(100, Math.round(c.pct)));

          const diff =
            c.poly !== null && c.kalshi !== null ? c.poly - c.kalshi : 0;
          const polyHigher =
            c.poly !== null && c.kalshi !== null && diff >= 1.0;
          const kalshiHigher =
            c.poly !== null && c.kalshi !== null && diff <= -1.0;

          const bookCols = booksExist
            ? `
              <td class="num">${formatBookPill(c.best, mode, isLeader)}</td>
              <td class="hideM term-hide-2col num">${formatBookPill(c.second, mode, false)}</td>
            `
            : "";

          return `
            <tr
              class="${isLeader ? "leader-row" : ""}"
              data-term-cat="${esc(cat.slug)}"
              data-term-cid="${c.id}"
            >
              <td class="td-rank">${idx + 1}</td>
              <td>
                <div class="td-contender-wrap">
                  <span class="td-name">${esc(c.name)}</span>
                  ${c.sub ? `<span class="td-sub">· ${esc(c.sub)}</span>` : ""}
                </div>
              </td>
              <td class="${booksExist ? "hideM term-hide-2col" : "hideM"}">
                <div class="pbar-track"><div class="pbar-fill" style="width:${barWidth}%"></div></div>
              </td>
              <td class="${booksExist ? "hideM " : ""}num td-prob">${formatMarketCell(c.pct, mode)}</td>
              <td class="num ${chg.cls}">${esc(chg.text)}</td>
              <td class="hideM num">${formatMarketCell(c.kalshi, mode, kalshiHigher)}</td>
              <td class="hideM num">${formatMarketCell(c.poly, mode, polyHigher)}</td>
              ${bookCols}
            </tr>
          `;
        })
        .join("");

      const colgroupHtml = booksExist
        ? `
          <colgroup>
            <col style="width:32px">
            <col>
            <col class="hideM term-hide-2col" style="width:94px">
            <col class="hideM" style="width:66px">
            <col style="width:88px">
            <col class="hideM" style="width:66px">
            <col class="hideM" style="width:66px">
            <col style="width:125px">
            <col class="hideM term-hide-2col" style="width:125px">
          </colgroup>
        `
        : `
          <colgroup>
            <col style="width:28px">
            <col>
            <col class="hideM" style="width:74px">
            <col style="width:68px">
            <col style="width:88px">
            <col class="hideM" style="width:72px">
            <col class="hideM" style="width:72px">
          </colgroup>
        `;

      const headCols = booksExist
        ? `
          <th>#</th>
          <th>contender</th>
          <th class="hideM term-hide-2col">bar</th>
          <th class="hideM num">prob</th>
          <th class="num">24h</th>
          <th class="hideM num">kalshi</th>
          <th class="hideM num">poly</th>
          <th class="num">best</th>
          <th class="hideM term-hide-2col num">2nd</th>
        `
        : `
          <th>#</th>
          <th>contender</th>
          <th class="hideM">bar</th>
          <th class="num">prob</th>
          <th class="num">24h</th>
          <th class="hideM num">kalshi</th>
          <th class="hideM num">poly</th>
        `;

      return `
        <section class="term-cat-block">
          <div class="term-cat-head">
            <h2 class="term-cat-title">${esc(cat.name)}</h2>
            <span style="color:var(--mut);font-size:17px">${esc(cat.sub)}</span>
          </div>
          <table class="term-table">
            ${colgroupHtml}
            <thead>
              <tr>
                ${headCols}
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </section>
      `;
    })
    .join("");
}

function renderMarqueeHalf(board: BoardSnapshot): string {
  const moverItems = board.movers.map((m) => {
    const icon = m.chg >= 0 ? "🚀" : "📉";
    const chg = formatChgBadge(m.chg);
    return `
      <span class="marquee-item" data-mq-cat="${esc(m.catSlug)}" data-mq-cid="${m.contenderId}">
        <span>${icon} ${esc(m.name)}</span>
        <span class="${chg.cls}">${esc(chg.text)}</span>
        <span style="color:var(--mut)">(${esc(m.cat)})</span>
      </span>
    `;
  });

  const leaderItems = board.categories
    .filter((cat) => cat.contenders.length > 0)
    .map((cat) => {
      const leader = cat.contenders[0]!;
      return `
        <span class="marquee-item" data-mq-cat="${esc(cat.slug)}" data-mq-cid="${leader.id}">
          <span style="color:var(--pink)">★</span>
          <span>${esc(cat.shortName)}:</span>
          <strong style="color:var(--gold)">${esc(leader.name)} ${esc(formatPctSummary(leader.pct))}</strong>
        </span>
      `;
    });

  return [...moverItems, ...leaderItems].join("");
}

export function renderTerminalView(container: HTMLElement, board: BoardSnapshot): void {
  let mode: TerminalOddsMode = "pct";
  const marqueeHalf = renderMarqueeHalf(board);

  container.innerHTML = `
    <section>
      <div class="sec-label"><span class="sec-star">★</span> 🔥 movers · last 24h</div>
      <div class="marquee-wrap">
        <div class="marquee-track" id="termMarqueeTrack">
          <div style="display:flex">${marqueeHalf}</div>
          <div style="display:flex" aria-hidden="true">${marqueeHalf}</div>
        </div>
      </div>
    </section>

    <div class="term-ctrl-bar">
      <span class="term-hint">&gt; terminal board · tap any row for chart</span>
      <div class="seg-group" role="group" aria-label="Terminal odds display format">
        <button type="button" class="seg-btn active" data-term-mode="pct" id="termModePct">%</button>
        <button type="button" class="seg-btn" data-term-mode="american" id="termModeAm">American</button>
      </div>
    </div>

    <div id="termTables" class="term-grid">
      ${renderTerminalTablesHtml(board, mode)}
    </div>

    ${renderOutliersSection(board.outliers)}

    <div class="board-footer-bar">
      <a class="full-table-link" href="/${esc(board.showSlug)}/table" data-nav id="terminalFullTableLink">▶ View full table →</a>
      <span style="color:var(--mut)">terminal v5.2 · isolated show snapshot</span>
    </div>
  `;

  // Update ONLY #termTables on [% | American] toggle so marquee animation never resets
  container.querySelectorAll<HTMLButtonElement>("button[data-term-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next: TerminalOddsMode = btn.dataset.termMode === "american" ? "american" : "pct";
      if (next === mode) return;
      mode = next;

      container.querySelectorAll<HTMLButtonElement>("button[data-term-mode]").forEach((b) => {
        b.classList.toggle("active", b.dataset.termMode === mode);
      });

      const tablesEl = container.querySelector<HTMLElement>("#termTables");
      if (tablesEl) {
        tablesEl.innerHTML = renderTerminalTablesHtml(board, mode);
      }
    });
  });

  container.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    const row = target.closest<HTMLElement>("tr[data-term-cat]");
    if (row) {
      const catSlug = row.dataset.termCat!;
      const cid = Number(row.dataset.termCid ?? "0");
      const cat = board.categories.find((c) => c.slug === catSlug);
      if (cat) {
        void openChartModal({
          showSlug: board.showSlug,
          showShortName: board.showShortName,
          category: cat,
          contenderId: cid,
        });
      }
      return;
    }

    const mqItem = target.closest<HTMLElement>("[data-mq-cat]");
    if (mqItem) {
      const catSlug = mqItem.dataset.mqCat!;
      const cid = Number(mqItem.dataset.mqCid ?? "0");
      const cat = board.categories.find((c) => c.slug === catSlug);
      if (cat) {
        void openChartModal({
          showSlug: board.showSlug,
          showShortName: board.showShortName,
          category: cat,
          contenderId: cid,
        });
      }
      return;
    }

    const arbCard = target.closest<HTMLElement>("[data-outlier-cat]");
    if (arbCard) {
      const catSlug = arbCard.dataset.outlierCat!;
      const cid = Number(arbCard.dataset.outlierCid ?? "0");
      const cat = board.categories.find((c) => c.slug === catSlug);
      if (cat) {
        void openChartModal({
          showSlug: board.showSlug,
          showShortName: board.showShortName,
          category: cat,
          contenderId: cid,
        });
      }
    }
  });
}
