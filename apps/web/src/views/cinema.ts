import {
  formatPctSummary,
  type BoardSnapshot,
  type CategoryBoard,
  type ContenderItem,
  type OutlierItem,
} from "@awardsodds/shared";
import { badge, hasAnyBooks, renderExchangeSplitsHtml } from "../lib/books.js";
import { esc } from "../lib/escape.js";
import { mountMoversDrawer } from "../lib/movers.js";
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
      sub: "tap for chart",
    };
  }

  const splits = renderExchangeSplitsHtml(active.poly, active.kalshi);
  if (splits) {
    return {
      main: splits,
      sub: "tap for chart",
    };
  }

  return {
    main: `<span>${esc(formatPctSummary(active.pct))}</span>`,
    sub: "tap for chart",
  };
}

function renderStripCornerBadge(c: ContenderItem, booksExist: boolean): string {
  if (c.best) {
    return `<span>${badge(c.best.book)} ${esc(c.best.odds)}</span>`;
  }
  if (!booksExist) {
    const splits = renderExchangeSplitsHtml(c.poly, c.kalshi);
    if (splits) return splits;
  }
  return `<span class="muted-dash">—</span>`;
}

export function renderOutliersSection(outliers: OutlierItem[]): string {
  const topThree = outliers.slice(0, 3);
  if (topThree.length === 0) return "";
  const medals = ["🥇 #1", "🥈 #2", "🥉 #3"];

  return `
    <section class="outliers-section">
      <div class="sec-label"><span class="sec-star">★</span> Widest Outliers — Book vs Poly</div>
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
                <div class="arb-prices num-tab">
                  <span>${badge(o.book)} <strong>${esc(o.odds)}</strong> vs ${renderExchangeSplitsHtml(o.poly, null)}</span>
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

  const backLeaderHtml =
    safeIdx !== 0
      ? `<button type="button" class="back-leader-btn" data-reset-leader="${esc(cat.slug)}">★ back to leader</button>`
      : "";

  const pill = renderHeroMarketPill(active);

  return `
    <h2 class="cat">${esc(cat.name)}</h2>

    <div class="hero-stage">
      <span class="vf-corner c-tl"></span>
      <span class="vf-corner c-tr"></span>
      <span class="vf-corner c-bl"></span>
      <span class="vf-corner c-br"></span>

      ${renderHeroVisual(active.name, active.pic, seedBase, active.img, active.backdrop)}
      <div class="hero-scrim"></div>
      ${backLeaderHtml}

      <div class="hero-top-left">
        <h3 class="hero-name">${esc(active.name)}</h3>
        ${active.sub ? `<p class="hero-sub">${esc(active.sub)}</p>` : ""}
      </div>

      <div class="hero-bottom-left">
        <div class="hero-pct-row num-tab">
          <span class="hero-pct">${esc(formatPctSummary(active.pct))}</span>
          <span class="hero-chg ${chg.cls}">${esc(chg.text)}</span>
        </div>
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
                  <div class="scell-rank num-tab"><span>#${idx + 1}</span> <span class="${itemChg.cls}">${esc(itemChg.text)}</span></div>
                  <div class="scell-name">${esc(c.name)}</div>
                  ${c.sub ? `<div class="scell-sub">${esc(c.sub)}</div>` : ""}
                </div>
              </div>
              <div class="scell-foot num-tab">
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

function scrollActiveCellIntoStrip(sectionEl: HTMLElement, prevScrollLeft?: number): void {
  const strip = sectionEl.querySelector<HTMLElement>(".contender-strip");
  if (!strip) return;
  if (typeof prevScrollLeft === "number") {
    strip.scrollLeft = prevScrollLeft;
  }
  const activeCell = strip.querySelector<HTMLElement>(".scell.active");
  if (!activeCell) return;

  const cellLeft = activeCell.offsetLeft;
  const cellRight = cellLeft + activeCell.offsetWidth;
  const viewLeft = strip.scrollLeft;
  const viewRight = viewLeft + strip.clientWidth;

  if (cellLeft < viewLeft || cellRight > viewRight) {
    const targetLeft = Math.max(
      0,
      cellLeft - Math.round((strip.clientWidth - activeCell.offsetWidth) / 2)
    );
    strip.scrollTo({ left: targetLeft, behavior: "smooth" });
  }
}

export function renderCinemaView(container: HTMLElement, board: BoardSnapshot): () => void {
  const selectedByCat = new Map<string, number>();
  const hoveredCats = new Set<string>();
  const pausedUntilByCat = new Map<string, number>();
  const booksExist = hasAnyBooks(board);

  const AUTO_ADVANCE_MS = 20_000;
  const MANUAL_PAUSE_MS = 60_000;
  const MAX_CYCLE_DEPTH = 5;

  container.innerHTML = `
    <div id="cinemaMoversRoot"></div>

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
      <span style="color:var(--mut)">film categories only</span>
    </div>
  `;

  function selectCategoryContender(catSlug: string, idx: number, ensureVisible: boolean): void {
    const catIdx = board.categories.findIndex((c) => c.slug === catSlug);
    const cat = board.categories[catIdx];
    const sectionEl = container.querySelector<HTMLElement>(`[data-cat-section="${catSlug}"]`);
    if (!cat || !sectionEl) return;

    const prevStrip = sectionEl.querySelector<HTMLElement>(".contender-strip");
    const prevScrollLeft = prevStrip ? prevStrip.scrollLeft : 0;
    selectedByCat.set(catSlug, idx);
    sectionEl.innerHTML = renderCategoryBlockInner(cat, catIdx, idx, booksExist);
    if (ensureVisible) {
      scrollActiveCellIntoStrip(sectionEl, prevScrollLeft);
    } else {
      const nextStrip = sectionEl.querySelector<HTMLElement>(".contender-strip");
      if (nextStrip) nextStrip.scrollLeft = prevScrollLeft;
    }
  }

  // Mount expandable multi-window Movers drawer
  const moversRoot = container.querySelector<HTMLElement>("#cinemaMoversRoot");
  if (moversRoot) {
    mountMoversDrawer(moversRoot, board, (catSlug, contenderId) => {
      const cat = board.categories.find((c) => c.slug === catSlug);
      if (!cat) return;
      const idx = cat.contenders.findIndex((c) => c.id === contenderId);
      if (idx >= 0) {
        pausedUntilByCat.set(catSlug, Date.now() + MANUAL_PAUSE_MS);
        selectCategoryContender(catSlug, idx, true);
      }
      void openChartModal({
        showSlug: board.showSlug,
        showShortName: board.showShortName,
        category: cat,
        contenderId,
      });
    });
  }

  // Click-and-drag horizontal scrolling on every .contender-strip
  let dragStrip: HTMLElement | null = null;
  let dragStartX = 0;
  let dragStartScrollLeft = 0;
  let didDrag = false;
  let suppressNextClickUntil = 0;

  const onPointerDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement | null;
    const strip = target?.closest<HTMLElement>(".contender-strip");
    if (!strip) return;
    dragStrip = strip;
    dragStartX = ev.clientX;
    dragStartScrollLeft = strip.scrollLeft;
    didDrag = false;
  };

  const onPointerMove = (ev: PointerEvent) => {
    if (!dragStrip) return;
    const dx = ev.clientX - dragStartX;
    if (!didDrag && Math.abs(dx) > 5) {
      didDrag = true;
      dragStrip.classList.add("is-dragging");
      const sectionEl = dragStrip.closest<HTMLElement>("[data-cat-section]");
      const slug = sectionEl?.dataset.catSection;
      if (slug) pausedUntilByCat.set(slug, Date.now() + MANUAL_PAUSE_MS);
    }
    if (didDrag) {
      dragStrip.scrollLeft = dragStartScrollLeft - dx;
    }
  };

  const onPointerUp = () => {
    if (!dragStrip) return;
    if (didDrag) {
      dragStrip.classList.remove("is-dragging");
      suppressNextClickUntil = Date.now() + 250;
    }
    dragStrip = null;
    didDrag = false;
  };

  container.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);

  // Pause auto-advance while hovering a category tile
  const onPointerOver = (ev: PointerEvent) => {
    const sec = (ev.target as HTMLElement | null)?.closest<HTMLElement>("[data-cat-section]");
    if (sec?.dataset.catSection) hoveredCats.add(sec.dataset.catSection);
  };
  const onPointerOut = (ev: PointerEvent) => {
    const sec = (ev.target as HTMLElement | null)?.closest<HTMLElement>("[data-cat-section]");
    const related = ev.relatedTarget as HTMLElement | null;
    if (sec?.dataset.catSection && (!related || !sec.contains(related))) {
      hoveredCats.delete(sec.dataset.catSection);
    }
  };
  container.addEventListener("pointerover", onPointerOver);
  container.addEventListener("pointerout", onPointerOut);

  // Staggered 20-second auto-advance across top 5 contenders per tile
  const timers: number[] = [];
  board.categories.forEach((cat, catIdx) => {
    const cycleCount = Math.min(MAX_CYCLE_DEPTH, cat.contenders.length);
    if (cycleCount <= 1) return;

    const staggerMs = AUTO_ADVANCE_MS + ((catIdx * 2300) % AUTO_ADVANCE_MS);
    const startTimer = window.setTimeout(() => {
      const tick = () => {
        if (document.hidden) return;
        if (hoveredCats.has(cat.slug)) return;
        const pausedUntil = pausedUntilByCat.get(cat.slug) ?? 0;
        if (Date.now() < pausedUntil) return;
        if (document.getElementById("modalBackdrop")) return;

        const current = selectedByCat.get(cat.slug) ?? 0;
        const nextIdx = (current + 1) % cycleCount;
        selectCategoryContender(cat.slug, nextIdx, true);
      };
      tick();
      const intervalId = window.setInterval(tick, AUTO_ADVANCE_MS);
      timers.push(intervalId);
    }, staggerMs);
    timers.push(startTimer);
  });

  // Event delegation inside Cinema container
  const onClick = (ev: MouseEvent) => {
    if (Date.now() < suppressNextClickUntil) {
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }

    const target = ev.target as HTMLElement | null;
    if (!target) return;

    const selectBtn = target.closest<HTMLButtonElement>("button[data-select-cat]");
    if (selectBtn) {
      const catSlug = selectBtn.dataset.selectCat!;
      const idx = Number(selectBtn.dataset.selectIdx ?? "0");
      pausedUntilByCat.set(catSlug, Date.now() + MANUAL_PAUSE_MS);
      selectCategoryContender(catSlug, idx, false);
      return;
    }

    const resetBtn = target.closest<HTMLButtonElement>("button[data-reset-leader]");
    if (resetBtn) {
      const catSlug = resetBtn.dataset.resetLeader!;
      pausedUntilByCat.delete(catSlug);
      selectCategoryContender(catSlug, 0, true);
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
  };
  container.addEventListener("click", onClick);

  return () => {
    container.removeEventListener("pointerdown", onPointerDown);
    container.removeEventListener("pointerover", onPointerOver);
    container.removeEventListener("pointerout", onPointerOut);
    container.removeEventListener("click", onClick);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    for (const id of timers) {
      window.clearTimeout(id);
      window.clearInterval(id);
    }
  };
}
