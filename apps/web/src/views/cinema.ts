import type { BoardSnapshot, CategoryBoard, OutlierItem } from "@awardsodds/shared";
import { badge } from "../lib/books.js";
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
                  ${renderMiniAvatar(o.name, o.pic, o.contenderId)}
                  <div style="min-width:0">
                    <div class="arb-name">${esc(o.name)}</div>
                    <div class="arb-cat">${esc(o.cat)}</div>
                  </div>
                </div>
                <div class="arb-prices">
                  <span>${badge(o.book)} <strong>${esc(o.odds)}</strong> vs poly ${Math.round(o.poly)}%</span>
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
  selectedIdx: number
): string {
  const safeIdx =
    selectedIdx >= 0 && selectedIdx < cat.contenders.length ? selectedIdx : 0;
  const active = cat.contenders[safeIdx];
  if (!active) return "";

  const seedBase = catIdx * 17 + safeIdx;
  const chg = formatChgBadge(active.chg);

  const backLeaderHtml =
    safeIdx !== 0
      ? `<button type="button" class="back-leader-btn" data-reset-leader="${esc(cat.slug)}">★ back to leader</button>`
      : "";

  const bookpillMain = active.best
    ? `${badge(active.best.book)} <span>${esc(active.best.odds)}</span>`
    : `<span>POLY ${Math.round(active.pct)}%</span>`;
  const bookpillSub = active.best
    ? "best in market · tap for chart"
    : "market line · tap for chart";

  return `
    <h2 class="cat">${esc(cat.name)}</h2>
    <div class="cat-sub">&gt; ${esc(cat.sub || "market vs books")}</div>

    <div class="hero-stage">
      <span class="vf-corner c-tl"></span>
      <span class="vf-corner c-tr"></span>
      <span class="vf-corner c-bl"></span>
      <span class="vf-corner c-br"></span>

      ${renderHeroVisual(active.name, active.pic, seedBase)}
      <div class="hero-scrim"></div>
      ${backLeaderHtml}

      <div class="hero-bottom-left">
        <div class="hero-pct-row">
          <span class="hero-pct">${Math.round(active.pct)}%</span>
          <span class="hero-chg ${chg.cls}">${esc(chg.text)}</span>
        </div>
        <h3 class="hero-name">${esc(active.name)}</h3>
        <p class="hero-sub">${esc(active.sub)}</p>
      </div>

      <button
        type="button"
        class="bookpill"
        data-open-chart-cat="${esc(cat.slug)}"
        data-open-chart-cid="${active.id}"
      >
        <span class="bookpill-main">${bookpillMain}</span>
        <span class="bookpill-sub">${bookpillSub}</span>
      </button>
    </div>

    <div class="contender-strip" role="listbox" aria-label="${esc(cat.name)} contenders">
      ${cat.contenders
        .map((c, idx) => {
          const itemChg = formatChgBadge(c.chg);
          const miniBook = c.best
            ? `<span>${badge(c.best.book)} ${esc(c.best.odds)}</span>`
            : `<span class="muted-dash">—</span>`;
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
                ${renderMiniAvatar(c.name, c.pic, catIdx * 17 + idx)}
                <div class="scell-meta">
                  <div class="scell-rank">#${idx + 1} · <span class="${itemChg.cls}">${esc(itemChg.text)}</span></div>
                  <div class="scell-name">${esc(c.name)}</div>
                  <div class="scell-sub">${esc(c.sub)}</div>
                </div>
              </div>
              <div class="scell-foot">
                <span class="scell-pct">${Math.round(c.pct)}%</span>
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

    <div id="cinemaCategories">
      ${board.categories
        .map(
          (cat, catIdx) => `
            <section class="cat-section" id="cat-${esc(cat.slug)}" data-cat-section="${esc(cat.slug)}" data-cat-idx="${catIdx}">
              ${renderCategoryBlockInner(cat, catIdx, 0)}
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
        sectionEl.innerHTML = renderCategoryBlockInner(cat, catIdx, idx);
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
        sectionEl.innerHTML = renderCategoryBlockInner(cat, catIdx, 0);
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
