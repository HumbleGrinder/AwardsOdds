import {
  formatPctSummary,
  type BoardSnapshot,
  type CategoryBoard,
  type ContenderItem,
  type OutlierItem,
} from "@awardsodds/shared";
import { badge, hasAnyBooks } from "../lib/books.js";
import { esc } from "../lib/escape.js";
import { renderHeroVisual, renderMiniAvatar } from "../lib/portrait.js";
import { openChartModal } from "../modal/chart.js";

export function formatChgBadge(chg: number): { cls: string; text: string } {
  if (chg >= 0.05) {
    return { cls: "chg-up", text: `▲ +${chg.toFixed(1)}%` };
  }
  if (chg <= -0.05) {
    return { cls: "chg-down", text: `▼ ${chg.toFixed(1)}%` };
  }
  return { cls: "chg-flat", text: "0.0%" };
}

function renderHeroMarketPill(active: ContenderItem): { main: string; sub: string } {
  if (active.best) {
    return {
      main: `${badge(active.best.book)} <span>${esc(active.best.odds)}</span>`,
      sub: "best in market · tap for chart",
    };
  }

  if (active.poly !== null && active.kalshi !== null) {
    return {
      main: `${badge("Polymarket")} <span>${esc(formatPctSummary(active.poly))}</span> <span class="muted-dash">·</span> ${badge("Kalshi")} <span>${esc(formatPctSummary(active.kalshi))}</span>`,
      sub: "market line · tap for chart",
    };
  }

  if (active.poly !== null) {
    return {
      main: `${badge("Polymarket")} <span>${esc(formatPctSummary(active.poly))}</span>`,
      sub: "market line · tap for chart",
    };
  }

  if (active.kalshi !== null) {
    return {
      main: `${badge("Kalshi")} <span>${esc(formatPctSummary(active.kalshi))}</span>`,
      sub: "kalshi-only · tap for chart",
    };
  }

  return {
    main: `<span>${esc(formatPctSummary(active.pct))}</span>`,
    sub: "market line · tap for chart",
  };
}

function renderStripCornerBadge(c: ContenderItem, booksExist: boolean): string {
  if (c.best) {
    return `<span>${badge(c.best.book)} ${esc(c.best.odds)}</span>`;
  }
  if (!booksExist) {
    if (c.poly !== null && c.kalshi !== null) {
      return `<span>${badge("Kalshi")} ${esc(formatPctSummary(c.kalshi))}</span>`;
    }
    if (c.kalshi !== null) {
      return `<span>${badge("Kalshi")}</span>`;
    }
    if (c.poly !== null) {
      return `<span>${badge("Polymarket")}</span>`;
    }
  }
  return `<span class="muted-dash">—</span>`;
}

export function renderOutliersSection(outliers: OutlierItem[]): string {
  const topThree = outliers.slice(0, 3);
  if (topThree.length === 0) return "";
  const medals = ["🥇 #1", "🥈 #2", "🥉 #3"];

  return `
    <section class="outliers-section">
      <div class="sec-label"><span class="sec-star">★</span> 💸 widest outliers · book vs poly</div>
      <div class="outliers-grid">
        ${topThree
          .map((o, idx) => {
            const dirClass = o.dir === "LONG" ? "long" : "short";
            return `
              <article
                class="arb"
                data-outlier-cat="${esc(o.catSlug)}"
                data-outlier-cid="${o.contenderId}"
                role="button"
                tabindex="0"
              >
                <div class="arb-top">
                  <span class="arb-medal">${medals[idx] ?? `#${idx + 1}`}</span>
                  <span class="dir-chip ${dirClass}">${esc(o.dir)}</span>
                </div>
                <div class="arb-body">
                  ${renderMiniAvatar(o.name, o.pic, o.contenderId, o.img)}
                  <div style="min-width:0">
                    <div class="arb-name">${esc(o.name)}</div>
                    <div class="arb-cat">${esc(o.cat)}</div>
                  </div>
                </div>
                <div class="arb-prices">
                  <span>${badge(o.book)} <strong>${esc(o.odds)}</strong> vs poly ${esc(formatPctSummary(o.poly))}</span>
                  <span class="arb-off">${o.off.toFixed(1)}% off</span>
                </div>
              </article>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderCategoryBlockInner(
  cat: CategoryBoard,
  catIdx: number,
  selectedIdx: number,
  booksExist: boolean
): string {
  const safeIdx =
    selectedIdx >= 0 && selectedIdx < cat.contenders.length ? selectedIdx : 0;
  const active = cat.contenders[safeIdx];
  if (!active) return "";

  const seedBase = catIdx * 17 + safeIdx;
  const chg = formatChgBadge(active.chg);
  const isKalshiOnlyCat =
    cat.contenders.length > 0 &&
    cat.contenders.every((c) => c.poly === null && c.kalshi !== null);

  const backLeaderHtml =
    safeIdx !== 0
      ? `<button type="button" class="back-leader-btn" data-reset-leader="${esc(cat.slug)}">★ back to leader</button>`
      : "";

  const pill = renderHeroMarketPill(active);
  const catSubText = cat.sub
    ? isKalshiOnlyCat
      ? `${cat.sub} · kalshi-only`
      : cat.sub
    : isKalshiOnlyCat
    ? "kalshi-only market"
    : booksExist
    ? "market vs books"
    : "polymarket vs kalshi";

  return `
    <h2 class="cat">${esc(cat.name)}</h2>
    <div class="cat-sub">&gt; ${esc(catSubText)}</div>

    <div class="hero-stage">
      <span class="vf-corner c-tl"></span>
      <span class="vf-corner c-tr"></span>
      <span class="vf-corner c-bl"></span>
      <span class="vf-corner c-br"></span>

      ${renderHeroVisual(active.name, active.pic, seedBase, active.img, active.backdrop)}
      <div class="hero-scrim"></div>
      ${backLeaderHtml}

      <div class="hero-bottom-left">
        <div class="hero-pct-row">
          <span class="hero-pct">${esc(formatPctSummary(active.pct))}</span>
          <span class="hero-chg ${chg.cls}">${esc(chg.text)}</span>
        </div>
        <h3 class="hero-name">${esc(active.name)}</h3>
        ${active.sub ? `<p class="hero-sub">${esc(active.sub)}</p>` : ""}
      </div>

      <button
        type="button"
        class="bookpill"
        data-open-chart-cat="${esc(cat.slug)}"
        data-open-chart-cid="${active.id}"
      >
        <span class="bookpill-main">${pill.main}</span>
        <span class="bookpill-sub">${esc(pill.sub)}</span>
      </button>
    </div>

    <div class="contender-strip" role="listbox" aria-label="${esc(cat.name)} contenders">
      ${cat.contenders
        .map((c, idx) => {
          const itemChg = formatChgBadge(c.chg);
          const miniBook = renderStripCornerBadge(c, booksExist);
          return `
            <button
              type="button"
              class="scell ${idx === safeIdx ? "active" : ""}"
              data-select-cat="${esc(cat.slug)}"
              data-select-idx="${idx}"
              role="option"
              aria-selected="${idx === safeIdx ? "true" : "false"}"
            >
              <div class="scell-head">
                ${renderMiniAvatar(c.name, c.pic, catIdx * 17 + idx, c.img)}
                <div class="scell-meta">
                  <div class="scell-rank">#${idx + 1} · <span class="${itemChg.cls}">${esc(itemChg.text)}</span></div>
                  <div class="scell-name">${esc(c.name)}</div>
                  ${c.sub ? `<div class="scell-sub">${esc(c.sub)}</div>` : ""}
                </div>
              </div>
              <div class="scell-foot">
                <span class="scell-pct">${esc(formatPctSummary(c.pct))}</span>
                ${miniBook}
              </div>
            </button>
          `;
        })
        .join("")}
    </div>
  `;
}

export function renderCinemaView(container: HTMLElement, board: BoardSnapshot): void {
  const selectedByCat = new Map<string, number>();
  const booksExist = hasAnyBooks(board);

  const moversHtml =
    board.movers.length > 0
      ? `
        <section>
          <div class="sec-label"><span class="sec-star">★</span> 🔥 movers · last 24h</div>
          <div class="movers-rail">
            ${board.movers
              .map((m) => {
                const icon = m.chg >= 0 ? "🚀" : "📉";
                const chg = formatChgBadge(m.chg);
                return `
                  <button
                    type="button"
                    class="mchip"
                    data-mover-cat="${esc(m.catSlug)}"
                    data-mover-cid="${m.contenderId}"
                  >
                    <div class="mchip-top">
                      <span class="mchip-name">${icon} ${esc(m.name)}</span>
                      <span class="${chg.cls}">${esc(chg.text)}</span>
                    </div>
                    <div class="mchip-cat">${esc(m.cat)}</div>
                  </button>
                `;
              })
              .join("")}
          </div>
        </section>
      `
      : "";

  container.innerHTML = `
    ${moversHtml}

    <div id="cinemaCategories" class="cinema-grid">
      ${board.categories
        .map(
          (cat, catIdx) => `
            <section class="cat-section" id="cat-${esc(cat.slug)}" data-cat-section="${esc(cat.slug)}" data-cat-idx="${catIdx}">
              ${renderCategoryBlockInner(cat, catIdx, 0, booksExist)}
            </section>
          `
        )
        .join("")}
    </div>

    ${renderOutliersSection(board.outliers)}

    <div class="board-footer-bar">
      <a class="full-table-link" href="/${esc(board.showSlug)}/table" data-nav id="cinemaFullTableLink">▶ View full table →</a>
      <span style="color:var(--mut)">film categories only · zero tv clutter</span>
    </div>
  `;

  // Event delegation inside Cinema container so swapping hero contenders stays crisp and fast
  container.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    const selectBtn = target.closest<HTMLButtonElement>("button[data-select-cat]");
    if (selectBtn) {
      const catSlug = selectBtn.dataset.selectCat!;
      const idx = Number(selectBtn.dataset.selectIdx ?? "0");
      selectedByCat.set(catSlug, idx);
      const catIdx = board.categories.findIndex((c) => c.slug === catSlug);
      const cat = board.categories[catIdx];
      const sectionEl = container.querySelector<HTMLElement>(`[data-cat-section="${catSlug}"]`);
      if (cat && sectionEl) {
        sectionEl.innerHTML = renderCategoryBlockInner(cat, catIdx, idx, booksExist);
      }
      return;
    }

    const resetBtn = target.closest<HTMLButtonElement>("button[data-reset-leader]");
    if (resetBtn) {
      const catSlug = resetBtn.dataset.resetLeader!;
      selectedByCat.set(catSlug, 0);
      const catIdx = board.categories.findIndex((c) => c.slug === catSlug);
      const cat = board.categories[catIdx];
      const sectionEl = container.querySelector<HTMLElement>(`[data-cat-section="${catSlug}"]`);
      if (cat && sectionEl) {
        sectionEl.innerHTML = renderCategoryBlockInner(cat, catIdx, 0, booksExist);
      }
      return;
    }

    const chartTrigger = target.closest<HTMLElement>("[data-open-chart-cat]");
    if (chartTrigger) {
      const catSlug = chartTrigger.dataset.openChartCat!;
      const cid = Number(chartTrigger.dataset.openChartCid ?? "0");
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

    const moverChip = target.closest<HTMLElement>("[data-mover-cat]");
    if (moverChip) {
      const catSlug = moverChip.dataset.moverCat!;
      const cid = Number(moverChip.dataset.moverCid ?? "0");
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
