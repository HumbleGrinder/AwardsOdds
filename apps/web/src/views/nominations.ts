import {
  computeContenderAvgImpliedProb,
  computeSlateParlay,
  formatPctSummary,
  formatPctTable,
  pctToAm,
  type ContenderItem,
  type NominationsCategory,
  type NominationsSnapshot,
  type ShowsIndex,
} from "@awardsodds/shared";
import { badge } from "../lib/books.js";
import { showToast } from "../lib/clipboard.js";
import { esc } from "../lib/escape.js";
import { renderMiniAvatar } from "../lib/portrait.js";
import { formatShortCountdown, formatSmartAge } from "../lib/time.js";
import { openChartModal } from "../modal/chart.js";
import { registerRouteCleanup, setNominationsBuilderQueryParam } from "../router.js";
import { formatChgBadge } from "./cinema.js";
import type { TerminalOddsMode } from "./terminal.js";

const SLATE_STORAGE_KEY_PREFIX = "awardsodds_nominations_slate_v1_";

type SlateMap = Record<string, string[]>;

function loadStoredSlate(showSlug: string, nomBoard: NominationsSnapshot): SlateMap {
  const validByCat = new Map<string, { limit: number; slugs: Set<string> }>();
  for (const cat of nomBoard.categories) {
    validByCat.set(cat.slug, {
      limit: cat.slotLimit,
      slugs: new Set(cat.contenders.map((c) => c.slug)),
    });
  }

  try {
    const raw = window.localStorage.getItem(`${SLATE_STORAGE_KEY_PREFIX}${showSlug}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const clean: SlateMap = {};
    for (const [catSlug, list] of Object.entries(parsed as Record<string, unknown>)) {
      const spec = validByCat.get(catSlug);
      if (!spec || !Array.isArray(list)) continue;
      const deduped: string[] = [];
      for (const item of list) {
        if (typeof item === "string" && spec.slugs.has(item) && !deduped.includes(item)) {
          deduped.push(item);
          if (deduped.length >= spec.limit) break;
        }
      }
      if (deduped.length > 0) clean[catSlug] = deduped;
    }
    return clean;
  } catch {
    return {};
  }
}

function saveStoredSlate(showSlug: string, slate: SlateMap): void {
  try {
    window.localStorage.setItem(`${SLATE_STORAGE_KEY_PREFIX}${showSlug}`, JSON.stringify(slate));
  } catch {
    // Ignore storage quota errors
  }
}

function formatParlayPct(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return "0%";
  if (pct < 0.01) return "<0.01%";
  if (pct < 0.1) return `${pct.toFixed(2)}%`;
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

function formatNomCell(val: number | null, mode: TerminalOddsMode, highlight: boolean): string {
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
  return highlight ? `<span class="odd-hi">${raw}</span>` : raw;
}

function getAllSelectedPicks(
  nomBoard: NominationsSnapshot,
  slate: SlateMap
): Array<{ cat: NominationsCategory; contender: ContenderItem; avgProb: number }> {
  const picks: Array<{ cat: NominationsCategory; contender: ContenderItem; avgProb: number }> = [];
  for (const cat of nomBoard.categories) {
    const selectedSlugs = slate[cat.slug] ?? [];
    for (const slug of selectedSlugs) {
      const contender = cat.contenders.find((c) => c.slug === slug);
      if (!contender) continue;
      const avgProb = computeContenderAvgImpliedProb(
        contender.poly,
        contender.kalshi,
        contender.pct
      );
      picks.push({ cat, contender, avgProb });
    }
  }
  return picks;
}

async function copyTextFallback(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "true");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
}

const JOINT_NOMINEE_ALIASES: Record<string, { slug: string; name: string }> = {
  "javier-calvo": {
    slug: "javier-calvo-and-javier-ambrossi",
    name: "Javier Calvo & Javier Ambrossi",
  },
  "javier-ambrossi": {
    slug: "javier-calvo-and-javier-ambrossi",
    name: "Javier Calvo & Javier Ambrossi",
  },
  "javier-ambrossi-and-javier-calvo": {
    slug: "javier-calvo-and-javier-ambrossi",
    name: "Javier Calvo & Javier Ambrossi",
  },
};

function mergeJointNominees(raw: NominationsSnapshot): NominationsSnapshot {
  return {
    ...raw,
    categories: raw.categories.map((cat) => {
      const mergedByKey = new Map<string, ContenderItem>();
      const order: string[] = [];

      for (const c of cat.contenders) {
        const alias = JOINT_NOMINEE_ALIASES[c.slug];
        const key = alias ? alias.slug : c.slug;
        const existing = mergedByKey.get(key);
        if (!existing) {
          mergedByKey.set(key, alias ? { ...c, name: alias.name } : c);
          order.push(key);
        } else {
          const existingScore =
            (existing.poly !== null && existing.kalshi !== null ? 1000 : 0) + existing.pct;
          const nextScore =
            (c.poly !== null && c.kalshi !== null ? 1000 : 0) + c.pct;
          const winner = nextScore > existingScore ? c : existing;
          const other = winner === c ? existing : c;
          mergedByKey.set(key, {
            ...winner,
            name: alias ? alias.name : winner.name,
            poly: winner.poly ?? other.poly,
            kalshi: winner.kalshi ?? other.kalshi,
            img: winner.img ?? other.img,
          });
        }
      }

      const merged = order
        .map((k) => mergedByKey.get(k)!)
        .sort((a, b) => b.pct - a.pct);
      return { ...cat, contenders: merged };
    }),
  };
}

export function renderNominationsPage(
  container: HTMLElement,
  rawNomBoard: NominationsSnapshot,
  _showsIndex: ShowsIndex,
  initialBuilder: boolean = false
): void {
  const nomBoard = mergeJointNominees(rawNomBoard);
  document.title = `${nomBoard.showName} Nominations — awardsodds.com`;

  let builderActive = initialBuilder;
  let oddsMode: TerminalOddsMode = "pct";
  let catFilter = "all";
  let builderCatSlug = nomBoard.categories[0]?.slug ?? "best-picture";
  let ballotScope: "active" | "full" = "active";
  let screenshotModalOpen = false;
  let slate: SlateMap = loadStoredSlate(nomBoard.showSlug, nomBoard);

  const now = new Date();
  const countdownPill = formatShortCountdown(nomBoard.nominationDate, now);
  const ageText = formatSmartAge(nomBoard.generatedAt, now);
  const totalSlotsCapacity = nomBoard.categories.reduce((acc, c) => acc + c.slotLimit, 0);

  const renderOddsBoardHtml = (): string => {
    const visibleCats =
      catFilter === "all"
        ? nomBoard.categories
        : nomBoard.categories.filter((c) => c.slug === catFilter);

    const tablesHtml = visibleCats
      .map((cat) => {
        const rowsHtml = cat.contenders
          .map((c, idx) => {
            const chg = formatChgBadge(c.chg);
            const avgProb = computeContenderAvgImpliedProb(c.poly, c.kalshi, c.pct);
            const diff = c.poly !== null && c.kalshi !== null ? c.poly - c.kalshi : 0;
            const polyHi = c.poly !== null && c.kalshi !== null && diff >= 1.0;
            const kalshiHi = c.poly !== null && c.kalshi !== null && diff <= -1.0;
            const isInsideCutline = idx < cat.slotLimit;

            const cutlineRow =
              idx === cat.slotLimit - 1 && idx < cat.contenders.length - 1
                ? `
                  <tr class="nom-cutline-row" aria-hidden="true">
                    <td colspan="6">── top ${cat.slotLimit} nomination cutline ──</td>
                  </tr>
                `
                : "";

            return `
              <tr
                class="${isInsideCutline ? "nom-in-row" : "nom-bubble-row"}"
                data-nom-cat="${esc(cat.slug)}"
                data-nom-cid="${c.id}"
              >
                <td class="td-rank">${idx + 1}</td>
                <td>
                  <div class="td-contender-wrap">
                    <span class="td-name">${esc(c.name)}</span>
                    ${c.sub ? `<span class="td-sub">· ${esc(c.sub)}</span>` : ""}
                  </div>
                </td>
                <td class="num td-prob">${formatNomCell(avgProb, oddsMode, false)}</td>
                <td class="num ${chg.cls}">${esc(chg.text)}</td>
                <td class="hideM num">${formatNomCell(c.kalshi, oddsMode, kalshiHi)}</td>
                <td class="hideM num">${formatNomCell(c.poly, oddsMode, polyHi)}</td>
              </tr>
              ${cutlineRow}
            `;
          })
          .join("");

        return `
          <section class="term-cat-block">
            <div class="term-cat-head">
              <div style="display:flex;align-items:center;gap:8px;min-width:0">
                <h2 class="term-cat-title">${esc(cat.shortName)}</h2>
                <span class="nom-slot-tag">${cat.slotLimit} SLOTS</span>
              </div>
            </div>
            <table class="term-table">
              <colgroup>
                <col style="width:40px">
                <col>
                <col style="width:72px">
                <col style="width:88px">
                <col class="hideM" style="width:74px">
                <col class="hideM" style="width:74px">
              </colgroup>
              <thead>
                <tr>
                  <th>#</th>
                  <th>contender</th>
                  <th class="num">avg</th>
                  <th class="num">24h</th>
                  <th class="hideM num">${badge("Kalshi")} kal</th>
                  <th class="hideM num">${badge("Polymarket")} poly</th>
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

    return `
      <div class="nom-hero-banner">
        <div class="nom-hero-copy">
          <div class="nom-eyebrow">★ SEPARATE FROM WINNER ODDS · OSCAR NOMS DAY ${esc(nomBoard.nominationDate)}</div>
          <h1 class="hub-title" style="margin:4px 0 6px">${esc(nomBoard.showName.toUpperCase())} · NOMINATIONS</h1>
          <p class="hub-sub" style="font-size:19px">&gt; polymarket vs kalshi odds to earn an academy award nomination. tap any row for history.</p>
        </div>
        <button type="button" class="goldbtn nom-cta-btn" id="activateBuilderBtn">
          ★ BUILD YOUR OWN SLATE
        </button>
      </div>

      <div class="term-ctrl-bar">
        <span class="term-hint">&gt; nomination markets · top 10 Best Picture, top 5 all other categories</span>
        <div class="seg-group" role="group" aria-label="Nominations odds display format">
          <button type="button" class="seg-btn ${oddsMode === "pct" ? "active" : ""}" data-nom-mode="pct">%</button>
          <button type="button" class="seg-btn ${oddsMode === "american" ? "active" : ""}" data-nom-mode="american">American</button>
        </div>
      </div>

      <div class="filter-rail">
        <button type="button" class="filter-chip ${catFilter === "all" ? "active" : ""}" data-nom-filter="all">All (${nomBoard.categories.length})</button>
        ${nomBoard.categories
          .map(
            (c) => `
              <button type="button" class="filter-chip ${catFilter === c.slug ? "active" : ""}" data-nom-filter="${esc(c.slug)}">
                ${esc(c.shortName)} (${c.slotLimit})
              </button>
            `
          )
          .join("")}
      </div>

      <div class="term-grid">
        ${tablesHtml}
      </div>
    `;
  };

  const renderBallotCardInner = (isPosterModal: boolean): string => {
    const allPicks = getAllSelectedPicks(nomBoard, slate);
    const parlay = computeSlateParlay(allPicks.map((p) => p.avgProb));
    const activeCat =
      nomBoard.categories.find((c) => c.slug === builderCatSlug) ?? nomBoard.categories[0]!;
    const activeSlugs = slate[activeCat.slug] ?? [];

    const activeCatPicks = activeSlugs
      .map((s) => activeCat.contenders.find((c) => c.slug === s))
      .filter((c): c is ContenderItem => Boolean(c));
    const activeCatParlay = computeSlateParlay(
      activeCatPicks.map((c) => computeContenderAvgImpliedProb(c.poly, c.kalshi, c.pct))
    );

    const showFullBallot = isPosterModal || ballotScope === "full";

    let slotsBodyHtml = "";
    if (!showFullBallot) {
      const slotRows: string[] = [];
      for (let i = 0; i < activeCat.slotLimit; i++) {
        const c = activeCatPicks[i];
        const slotNum = String(i + 1).padStart(2, "0");
        if (c) {
          const avg = computeContenderAvgImpliedProb(c.poly, c.kalshi, c.pct);
          slotRows.push(`
            <div class="ballot-slot filled">
              <span class="ballot-num">${slotNum}</span>
              ${renderMiniAvatar(c.name, c.pic, c.id, c.img)}
              <div class="ballot-slot-meta">
                <div class="ballot-slot-name">${esc(c.name)}</div>
                ${c.sub ? `<div class="ballot-slot-sub">${esc(c.sub)}</div>` : ""}
              </div>
              <span class="ballot-slot-pct">${esc(formatPctSummary(avg))}</span>
              <button type="button" class="ballot-rm-btn" data-remove-pick="${esc(activeCat.slug)}::${esc(c.slug)}" aria-label="Remove ${esc(c.name)}">✕</button>
            </div>
          `);
        } else {
          slotRows.push(`
            <div class="ballot-slot empty">
              <span class="ballot-num">${slotNum}</span>
              <span class="ballot-empty-label">select nominee from left...</span>
            </div>
          `);
        }
      }
      slotsBodyHtml = `
        <div class="ballot-cat-bar">
          <span>${esc(activeCat.shortName)} (${activeCatPicks.length}/${activeCat.slotLimit})</span>
          <span style="color:var(--gold)">${activeCatPicks.length > 0 ? `cat parlay ${esc(formatParlayPct(activeCatParlay.combinedPct))} (${esc(activeCatParlay.americanOdds)})` : "0 picked"}</span>
        </div>
        <div class="ballot-slots-list">${slotRows.join("")}</div>
      `;
    } else {
      const populatedCats = nomBoard.categories.filter((c) => (slate[c.slug]?.length ?? 0) > 0);
      if (populatedCats.length === 0) {
        slotsBodyHtml = `
          <div class="ballot-empty-full">
            pick contenders across any category to assemble your 99th Oscars nomination slate.
          </div>
        `;
      } else {
        slotsBodyHtml = `
          <div class="ballot-full-grid ${isPosterModal ? "is-poster" : ""}">
            ${populatedCats
              .map((cat) => {
                const slugs = slate[cat.slug] ?? [];
                const items = slugs
                  .map((s) => cat.contenders.find((c) => c.slug === s))
                  .filter((c): c is ContenderItem => Boolean(c));
                return `
                  <div class="ballot-full-cat">
                    <div class="ballot-full-cat-head">
                      <span>${esc(cat.shortName)}</span>
                      <span>${items.length}/${cat.slotLimit}</span>
                    </div>
                    <div class="ballot-full-items">
                      ${items
                        .map((c, idx) => {
                          const avg = computeContenderAvgImpliedProb(c.poly, c.kalshi, c.pct);
                          return `
                            <div class="ballot-full-row">
                              <span class="ballot-num">${String(idx + 1).padStart(2, "0")}</span>
                              ${renderMiniAvatar(c.name, c.pic, c.id, c.img)}
                              <span class="ballot-full-name">${esc(c.name)}</span>
                              <span class="ballot-slot-pct">${esc(formatPctSummary(avg))}</span>
                            </div>
                          `;
                        })
                        .join("")}
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        `;
      }
    }

    const parlayPctText = parlay.count > 0 ? formatParlayPct(parlay.combinedPct) : "—";
    const parlayOneInText =
      parlay.oneInX !== null ? `1 in ${parlay.oneInX.toLocaleString("en-US")}` : "—";

    const scopeToggleHtml = isPosterModal
      ? ""
      : `
        <div class="seg-group" role="group" aria-label="Ballot display scope">
          <button type="button" class="seg-btn ${ballotScope === "active" ? "active" : ""}" data-ballot-scope="active">Active (${activeCatPicks.length}/${activeCat.slotLimit})</button>
          <button type="button" class="seg-btn ${ballotScope === "full" ? "active" : ""}" data-ballot-scope="full">Full Ballot (${allPicks.length})</button>
        </div>
      `;

    const actionsFooterHtml = isPosterModal
      ? `<div class="poster-watermark">awardsodds.com/oscars/nominations · raw independent parlay math</div>`
      : `
        <div class="ballot-actions">
          <button type="button" class="goldbtn" id="openScreenshotPosterBtn" ${allPicks.length === 0 ? "disabled" : ""}>📸 Screenshot Card</button>
          <button type="button" class="seg-btn ballot-copy-btn" id="copySlateDiscordBtn" ${allPicks.length === 0 ? "disabled" : ""}>⧉ Copy Slate</button>
        </div>
      `;

    return `
      <div class="ballot-card ${isPosterModal ? "is-poster-modal" : ""}">
        <span class="vf-corner c-tl"></span>
        <span class="vf-corner c-tr"></span>
        <span class="vf-corner c-bl"></span>
        <span class="vf-corner c-br"></span>

        <div class="ballot-head">
          <div>
            <div class="ballot-kicker">★ LETTERBOXD-STYLE SLATE · 99TH OSCARS</div>
            <h2 class="ballot-title">MY NOMINATION BALLOT</h2>
          </div>
          ${scopeToggleHtml}
        </div>

        <div class="parlay-banner">
          <div class="parlay-stat">
            <span class="parlay-label">PARLAY PROB</span>
            <span class="parlay-val">${esc(parlayPctText)}</span>
          </div>
          <div class="parlay-stat">
            <span class="parlay-label">AMERICAN</span>
            <span class="parlay-val">${esc(parlay.americanOdds)}</span>
          </div>
          <div class="parlay-stat">
            <span class="parlay-label">ODDS</span>
            <span class="parlay-val">${esc(parlayOneInText)}</span>
          </div>
          <div class="parlay-stat">
            <span class="parlay-label">SLOTS</span>
            <span class="parlay-val">${allPicks.length}/${totalSlotsCapacity}</span>
          </div>
        </div>

        ${slotsBodyHtml}
        ${actionsFooterHtml}
      </div>
    `;
  };

  const renderBuilderHtml = (): string => {
    const activeCat =
      nomBoard.categories.find((c) => c.slug === builderCatSlug) ?? nomBoard.categories[0]!;
    const selectedSet = new Set(slate[activeCat.slug] ?? []);
    const isCatFull = selectedSet.size >= activeCat.slotLimit;

    const categoryTabsHtml = nomBoard.categories
      .map((cat) => {
        const count = slate[cat.slug]?.length ?? 0;
        const full = count >= cat.slotLimit;
        return `
          <button
            type="button"
            class="filter-chip ${cat.slug === activeCat.slug ? "active" : ""} ${full ? "is-full" : ""}"
            data-builder-cat="${esc(cat.slug)}"
          >
            ${esc(cat.shortName)} · ${count}/${cat.slotLimit}
          </button>
        `;
      })
      .join("");

    const cardsHtml = activeCat.contenders
      .map((c, idx) => {
        const pickedIdx = (slate[activeCat.slug] ?? []).indexOf(c.slug);
        const isPicked = pickedIdx !== -1;
        const avgProb = computeContenderAvgImpliedProb(c.poly, c.kalshi, c.pct);
        const polyText = c.poly !== null ? `P ${formatPctSummary(c.poly)}` : "P —";
        const kalshiText = c.kalshi !== null ? `K ${formatPctSummary(c.kalshi)}` : "K —";

        return `
          <button
            type="button"
            class="nom-pick-card ${isPicked ? "picked" : ""} ${!isPicked && isCatFull ? "dimmed" : ""}"
            data-toggle-pick="${esc(activeCat.slug)}::${esc(c.slug)}"
          >
            <div class="nom-pick-top">
              <span class="nom-pick-rank">#${idx + 1}</span>
              <span class="nom-pick-badge ${isPicked ? "on" : ""}">
                ${isPicked ? `✓ SLOT #${pickedIdx + 1}` : "+ PICK"}
              </span>
            </div>
            <div class="nom-pick-body">
              ${renderMiniAvatar(c.name, c.pic, c.id, c.img)}
              <div style="min-width:0;flex:1">
                <div class="nom-pick-name">${esc(c.name)}</div>
                ${c.sub ? `<div class="nom-pick-sub">${esc(c.sub)}</div>` : ""}
              </div>
            </div>
            <div class="nom-pick-foot">
              <span class="nom-pick-avg">AVG ${esc(formatPctSummary(avgProb))}</span>
              <span class="nom-pick-split">${esc(polyText)} · ${esc(kalshiText)}</span>
            </div>
          </button>
        `;
      })
      .join("");

    return `
      <div class="nom-hero-banner builder-mode">
        <div class="nom-hero-copy">
          <div class="nom-eyebrow">★ BUILD YOUR OWN NOMINATIONS · RAW INDEPENDENT PARLAY</div>
          <h1 class="hub-title" style="margin:4px 0 6px">SLATE BUILDER · ${esc(activeCat.shortName.toUpperCase())}</h1>
          <p class="hub-sub" style="font-size:19px">&gt; click contenders to slot them into your ballot (${activeCat.slotLimit} slots for ${esc(activeCat.shortName)}). screenshot your finished slate.</p>
        </div>
        <button type="button" class="seg-btn builder-back-btn" id="exitBuilderBtn">
          ← BACK TO NOM ODDS
        </button>
      </div>

      <div class="filter-rail" id="builderCatTabs">
        ${categoryTabsHtml}
      </div>

      <div class="builder-workspace">
        <section class="builder-picker-pane">
          <div class="term-ctrl-bar" style="margin-bottom:14px">
            <span class="term-hint">&gt; pick up to ${activeCat.slotLimit} nominees (${selectedSet.size}/${activeCat.slotLimit} filled)</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="seg-btn" id="autoFillConsensusBtn">⚡ Fill Top ${activeCat.slotLimit}</button>
              <button type="button" class="seg-btn" id="clearCategorySlateBtn">✕ Clear Cat</button>
              <button type="button" class="seg-btn" id="resetAllSlateBtn">✕ Reset All</button>
            </div>
          </div>

          <div class="nom-pick-grid">
            ${cardsHtml}
          </div>
        </section>

        <aside class="builder-ballot-pane" aria-label="My nomination ballot">
          ${renderBallotCardInner(false)}
        </aside>
      </div>
    `;
  };

  const renderPosterModalHtml = (): string => {
    if (!screenshotModalOpen) return "";
    return `
      <div class="modal-backdrop" id="posterBackdrop" role="dialog" aria-modal="true" aria-label="Shareable Oscar Nomination Ballot">
        <div class="poster-modal-shell">
          <div class="poster-modal-bar">
            <span style="color:var(--gold);font-family:Silkscreen,monospace;font-size:12px">📸 SCREENSHOT READY · CROP &amp; FLEX</span>
            <button type="button" class="modal-close" id="closePosterBtn" aria-label="Close ballot poster">✕</button>
          </div>
          ${renderBallotCardInner(true)}
        </div>
      </div>
    `;
  };

  const renderPage = (): void => {
    const topActionHtml = builderActive
      ? `<button type="button" class="goldbtn" id="topToggleBuilderBtn">← nom odds</button>`
      : `<button type="button" class="goldbtn" id="topToggleBuilderBtn">★ build slate</button>`;

    container.innerHTML = `
      <div class="page-shell">
        <header class="topbar">
          <div class="topbar-inner">
            <div class="topbar-left">
              <a class="brand" href="/" data-nav>awards odds dot com<span class="cursor-block">▮</span></a>
              <div class="show-switcher">
                <a class="back-shows-link" href="/${esc(nomBoard.showSlug)}" data-nav>← ${esc(nomBoard.showShortName.toLowerCase())} winners</a>
                <span class="nom-topbar-label">★ Nominations</span>
              </div>
            </div>

            <div class="topbar-right">
              <a class="watchlist-nav-pill" href="/favorites" data-nav>★ Watchlist</a>
              <span class="meta-pill num-tab" title="Oscar Nominations Announcement: ${esc(nomBoard.nominationDate)}">${esc(countdownPill)}</span>
              <span class="meta-pill num-tab">${esc(ageText)}</span>
              ${topActionHtml}
            </div>
          </div>
        </header>

        <main class="wrap">
          ${builderActive ? renderBuilderHtml() : renderOddsBoardHtml()}
        </main>

        <footer class="site-footer">
          Come On You Spurs — imagery via TMDB
        </footer>
        ${renderPosterModalHtml()}
      </div>
    `;
  };

  renderPage();

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === "Escape" && screenshotModalOpen) {
      ev.preventDefault();
      screenshotModalOpen = false;
      renderPage();
    }
  };
  window.addEventListener("keydown", onKeyDown);
  registerRouteCleanup(() => {
    window.removeEventListener("keydown", onKeyDown);
  });

  container.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    if (target.id === "activateBuilderBtn" || target.id === "topToggleBuilderBtn" || target.id === "exitBuilderBtn") {
      builderActive = target.id === "activateBuilderBtn" ? true : target.id === "exitBuilderBtn" ? false : !builderActive;
      setNominationsBuilderQueryParam(builderActive);
      renderPage();
      return;
    }

    const modeBtn = target.closest<HTMLButtonElement>("button[data-nom-mode]");
    if (modeBtn) {
      const next: TerminalOddsMode = modeBtn.dataset.nomMode === "american" ? "american" : "pct";
      if (next !== oddsMode) {
        oddsMode = next;
        renderPage();
      }
      return;
    }

    const filterBtn = target.closest<HTMLButtonElement>("button[data-nom-filter]");
    if (filterBtn) {
      catFilter = filterBtn.dataset.nomFilter ?? "all";
      renderPage();
      return;
    }

    const nomRow = target.closest<HTMLElement>("tr[data-nom-cat]");
    if (nomRow && !builderActive) {
      const catSlug = nomRow.dataset.nomCat!;
      const cid = Number(nomRow.dataset.nomCid ?? "0");
      const cat = nomBoard.categories.find((c) => c.slug === catSlug);
      if (cat) {
        void openChartModal({
          showSlug: nomBoard.historySlug,
          showShortName: `${nomBoard.showShortName} Noms`,
          category: cat,
          contenderId: cid,
        });
      }
      return;
    }

    const builderTab = target.closest<HTMLButtonElement>("button[data-builder-cat]");
    if (builderTab) {
      const nextSlug = builderTab.dataset.builderCat;
      if (nextSlug && nextSlug !== builderCatSlug) {
        builderCatSlug = nextSlug;
        renderPage();
      }
      return;
    }

    const scopeBtn = target.closest<HTMLButtonElement>("button[data-ballot-scope]");
    if (scopeBtn) {
      const next = scopeBtn.dataset.ballotScope === "full" ? "full" : "active";
      if (next !== ballotScope) {
        ballotScope = next;
        renderPage();
      }
      return;
    }

    const pickBtn = target.closest<HTMLElement>("[data-toggle-pick], [data-remove-pick]");
    if (pickBtn) {
      const rawKey = pickBtn.dataset.togglePick ?? pickBtn.dataset.removePick ?? "";
      const [catSlug, cSlug] = rawKey.split("::");
      if (!catSlug || !cSlug) return;
      const cat = nomBoard.categories.find((c) => c.slug === catSlug);
      if (!cat) return;

      const current = [...(slate[catSlug] ?? [])];
      const existingIdx = current.indexOf(cSlug);
      if (existingIdx !== -1) {
        current.splice(existingIdx, 1);
      } else {
        if (current.length >= cat.slotLimit) {
          showToast(`${cat.shortName} is full (${cat.slotLimit}/${cat.slotLimit}) — remove one first`, 2200);
          return;
        }
        current.push(cSlug);
      }

      if (current.length > 0) {
        slate[catSlug] = current;
      } else {
        delete slate[catSlug];
      }
      saveStoredSlate(nomBoard.showSlug, slate);
      renderPage();
      return;
    }

    if (target.id === "autoFillConsensusBtn") {
      const activeCat = nomBoard.categories.find((c) => c.slug === builderCatSlug);
      if (activeCat) {
        slate[activeCat.slug] = activeCat.contenders
          .slice(0, activeCat.slotLimit)
          .map((c) => c.slug);
        saveStoredSlate(nomBoard.showSlug, slate);
        renderPage();
      }
      return;
    }

    if (target.id === "clearCategorySlateBtn") {
      delete slate[builderCatSlug];
      saveStoredSlate(nomBoard.showSlug, slate);
      renderPage();
      return;
    }

    if (target.id === "resetAllSlateBtn") {
      slate = {};
      saveStoredSlate(nomBoard.showSlug, slate);
      renderPage();
      return;
    }

    if (target.id === "openScreenshotPosterBtn") {
      screenshotModalOpen = true;
      renderPage();
      return;
    }

    if (target.id === "closePosterBtn" || target.id === "posterBackdrop") {
      screenshotModalOpen = false;
      renderPage();
      return;
    }

    if (target.id === "copySlateDiscordBtn") {
      const allPicks = getAllSelectedPicks(nomBoard, slate);
      if (allPicks.length === 0) return;
      const parlay = computeSlateParlay(allPicks.map((p) => p.avgProb));
      const oneIn = parlay.oneInX !== null ? `1 in ${parlay.oneInX.toLocaleString("en-US")}` : "—";
      const lines = [
        `🏆 MY ${nomBoard.showName.toUpperCase()} SLATE (${allPicks.length} picks)`,
        `Parlay Odds: ${parlay.americanOdds} (${formatParlayPct(parlay.combinedPct)} · ${oneIn})`,
        "",
      ];
      for (const cat of nomBoard.categories) {
        const slugs = slate[cat.slug] ?? [];
        if (slugs.length === 0) continue;
        const names = slugs
          .map((s) => cat.contenders.find((c) => c.slug === s)?.name ?? s)
          .join(", ");
        lines.push(`${cat.shortName} (${slugs.length}/${cat.slotLimit}): ${names}`);
      }
      lines.push("", "build yours → https://awardsodds.com/oscars/nominations?mode=builder");
      void copyTextFallback(lines.join("\n")).then(() => {
        showToast("slate copied — go flex in discord", 2200);
      });
    }
  });
}
