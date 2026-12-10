import {
  formatPctSummary,
  pctToAm,
  type CategoryBoard,
  type CategoryHistory,
  type ContenderItem,
} from "@awardsodds/shared";
import { badge, getBookStyle, renderExchangeSplitsHtml } from "../lib/books.js";
import { fetchCategoryHistory } from "../lib/data.js";
import { esc } from "../lib/escape.js";
import { isFavorite, makeFavKey, toggleFavorite } from "../lib/favorites.js";

type ChartAxisMode = "prob" | "american";
type ChartRangeMode = "48h" | "all";

interface ParsedPoint {
  raw: string;
  ms: number;
  val: number;
}

export interface OpenChartOptions {
  showSlug: string;
  showShortName: string;
  category: CategoryBoard;
  contenderId: number;
}

interface ModalState {
  opts: OpenChartOptions;
  primary: ContenderItem;
  history: CategoryHistory | null;
  loading: boolean;
  error: string | null;
  axisMode: ChartAxisMode;
  rangeMode: ChartRangeMode;
  ghostSlugs: Set<string>;
}

let state: ModalState | null = null;

export function closeChartModal(): void {
  state = null;
  const root = document.getElementById("modalRoot");
  if (root) {
    root.innerHTML = "";
  }
}

export function initChartModalGlobalEvents(): void {
  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && state !== null) {
      ev.preventDefault();
      closeChartModal();
    }
  });
}

function formatChartVal(pct: number | null, mode: ChartAxisMode): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  if (mode === "american") return pctToAm(pct);
  if (pct > 0 && pct < 0.1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(1)}%`;
}

function parseHistoryPointMs(pointStr: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(pointStr)) {
    return Date.parse(`${pointStr}T12:00:00Z`);
  }
  return Date.parse(pointStr);
}

function parsePoints(pts: Array<[string, number]>): ParsedPoint[] {
  const out: ParsedPoint[] = [];
  for (const [raw, val] of pts) {
    const ms = parseHistoryPointMs(raw);
    if (Number.isFinite(ms)) {
      out.push({ raw, ms, val });
    }
  }
  out.sort((a, b) => a.ms - b.ms);
  return out;
}

function determineDefaultRangeMode(hist: CategoryHistory): ChartRangeMode {
  const daySet = new Set<string>();
  let hasIntraday = false;
  for (const series of Object.values(hist.series)) {
    for (const [raw] of [...series.polymarket, ...series.kalshi]) {
      daySet.add(raw.slice(0, 10));
      if (raw.includes("T")) {
        hasIntraday = true;
      }
    }
  }
  return hasIntraday && daySet.size <= 3 ? "48h" : "all";
}

function formatPointLabel(pt: { raw: string; ms: number }, mode: "axis" | "tip", spanMs: number): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(pt.raw)) {
    return mode === "axis" ? pt.raw.slice(5) : pt.raw;
  }
  const d = new Date(pt.ms);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");

  if (mode === "tip") {
    return `${d.getFullYear()}-${mm}-${dd} ${hh}:${min}`;
  }
  if (spanMs <= 36 * 3600 * 1000) {
    return `${hh}:${min}`;
  }
  if (spanMs <= 72 * 3600 * 1000) {
    return `${mm}-${dd} ${hh}:${min}`;
  }
  return `${mm}-${dd}`;
}

function renderPrimaryMarketSummaryHtml(primary: ContenderItem): string {
  const splits = renderExchangeSplitsHtml(primary.poly, primary.kalshi);
  if (splits) return splits;
  return `<span class="num-tab">${esc(formatPctSummary(primary.pct))}</span>`;
}

interface ChartRenderResult {
  svgHtml: string;
  timeline: Array<{ ms: number; raw: string }>;
  minMs: number;
  maxMs: number;
  spanMs: number;
  polyPts: ParsedPoint[];
  kalshiPts: ParsedPoint[];
  ghostSeries: Array<{ slug: string; name: string; pts: ParsedPoint[] }>;
}

function renderSvgChart(st: ModalState): ChartRenderResult {
  const W = 780;
  const H = 290;
  const PAD_L = 54;
  const PAD_R = 20;
  const PAD_T = 24;
  const PAD_B = 32;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const hist = st.history;
  if (!hist) {
    return {
      timeline: [],
      minMs: 0,
      maxMs: 0,
      spanMs: 0,
      polyPts: [],
      kalshiPts: [],
      ghostSeries: [],
      svgHtml: `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"></svg>`,
    };
  }

  const primarySeries =
    hist.series[st.primary.slug] ??
    Object.values(hist.series).find((s) => s.contenderId === st.primary.id);

  let polyPts = parsePoints(primarySeries?.polymarket ?? []);
  let kalshiPts = parsePoints(primarySeries?.kalshi ?? []);
  let ghostSeries = Array.from(st.ghostSlugs)
    .map((slug) => {
      const gs = hist.series[slug];
      if (!gs) return null;
      const rawPts = gs.polymarket.length > 0 ? gs.polymarket : gs.kalshi;
      return { slug, name: gs.name, pts: parsePoints(rawPts) };
    })
    .filter((g): g is { slug: string; name: string; pts: ParsedPoint[] } => g !== null);

  const allUnfiltered = [
    ...polyPts,
    ...kalshiPts,
    ...ghostSeries.flatMap((g) => g.pts),
  ];

  if (st.rangeMode === "48h" && allUnfiltered.length > 0) {
    const latestMs = Math.max(...allUnfiltered.map((p) => p.ms));
    const cutoffMs = latestMs - 48 * 3600 * 1000;
    const fPoly = polyPts.filter((p) => p.ms >= cutoffMs);
    const fKalshi = kalshiPts.filter((p) => p.ms >= cutoffMs);
    const fGhosts = ghostSeries.map((g) => ({
      ...g,
      pts: g.pts.filter((p) => p.ms >= cutoffMs),
    }));

    if (fPoly.length > 0 || fKalshi.length > 0 || fGhosts.some((g) => g.pts.length > 0)) {
      polyPts = fPoly;
      kalshiPts = fKalshi;
      ghostSeries = fGhosts;
    }
  }

  const timelineMap = new Map<number, string>();
  for (const p of [...polyPts, ...kalshiPts, ...ghostSeries.flatMap((g) => g.pts)]) {
    if (!timelineMap.has(p.ms)) {
      timelineMap.set(p.ms, p.raw);
    }
  }

  const timeline = Array.from(timelineMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([ms, raw]) => ({ ms, raw }));

  if (timeline.length === 0) {
    const fallbackDay = hist.generatedAt.slice(0, 10);
    timeline.push({ ms: parseHistoryPointMs(fallbackDay), raw: fallbackDay });
  }

  const minMs = timeline[0]!.ms;
  const maxMs = timeline[timeline.length - 1]!.ms;
  const spanMs = Math.max(0, maxMs - minMs);

  const xOfMs = (ms: number): number => {
    if (timeline.length <= 1 || spanMs <= 0) return PAD_L + plotW / 2;
    const ratio = (ms - minMs) / spanMs;
    return PAD_L + Math.max(0, Math.min(1, ratio)) * plotW;
  };

  const yOfPct = (pct: number): number => {
    const clamped = Math.max(0, Math.min(100, pct));
    return PAD_T + (1 - clamped / 100) * plotH;
  };

  const yTicks = st.axisMode === "prob" ? [0, 25, 50, 75, 100] : [10, 25, 50, 75, 90];
  const gridLines = yTicks
    .map((t) => {
      const y = yOfPct(t).toFixed(1);
      const label = st.axisMode === "prob" ? `${t}%` : pctToAm(t);
      return `
        <line x1="${PAD_L}" y1="${y}" x2="${W - PAD_R}" y2="${y}" stroke="#3d1428" stroke-width="1"/>
        <text x="${PAD_L - 8}" y="${Number(y) + 4}" fill="#c896ae" font-family="Space Grotesk, sans-serif" font-size="11" font-weight="600" text-anchor="end">${esc(label)}</text>
      `;
    })
    .join("");

  // X-axis labels (start, middle, end)
  const xLabelIndices =
    timeline.length <= 2
      ? timeline.map((_, i) => i)
      : [0, Math.floor((timeline.length - 1) / 2), timeline.length - 1];
  const xLabels = Array.from(new Set(xLabelIndices))
    .map((idx) => {
      const pt = timeline[idx]!;
      const x = xOfMs(pt.ms).toFixed(1);
      const text = formatPointLabel(pt, "axis", spanMs);
      return `<text x="${x}" y="${H - 8}" fill="#c896ae" font-family="Space Grotesk, sans-serif" font-size="11" font-weight="600" text-anchor="middle">${esc(text)}</text>`;
    })
    .join("");

  // Vertical catalyst markers strictly within charted historical range [minMs, maxMs]
  const catalystLines =
    spanMs > 0
      ? hist.catalysts
          .filter((c) => {
            const ms = parseHistoryPointMs(c.date);
            return Number.isFinite(ms) && ms >= minMs && ms <= maxMs;
          })
          .map((c, idx) => {
            const xNum = xOfMs(parseHistoryPointMs(c.date));
            const x = xNum.toFixed(1);
            const nearRight = xNum > W * 0.72;
            const textX = (nearRight ? xNum - 4 : xNum + 4).toFixed(1);
            const anchor = nearRight ? "end" : "start";
            const textY = PAD_T + 12 + (idx % 3) * 14;
            return `
              <line x1="${x}" y1="${PAD_T}" x2="${x}" y2="${H - PAD_B}" stroke="#ff6ec7" stroke-opacity="0.45" stroke-width="1.5" stroke-dasharray="3 3"/>
              <text x="${textX}" y="${textY}" fill="#ff6ec7" font-family="Space Grotesk, sans-serif" font-size="11" font-weight="600" text-anchor="${anchor}">${esc(c.label)}</text>
            `;
          })
          .join("")
      : "";

  const buildPath = (pts: ParsedPoint[], color: string): string => {
    if (pts.length === 0) return "";
    if (pts.length === 1) {
      const y = yOfPct(pts[0]!.val).toFixed(1);
      return `<line x1="${PAD_L}" y1="${y}" x2="${W - PAD_R}" y2="${y}" stroke="${color}" stroke-opacity="0.4" stroke-width="1.5" stroke-dasharray="4 4"/>`;
    }
    const dAttr = pts
      .map((p, idx) => `${idx === 0 ? "M" : "L"} ${xOfMs(p.ms).toFixed(1)} ${yOfPct(p.val).toFixed(1)}`)
      .join(" ");
    return `<path d="${dAttr}" fill="none" stroke="${color}" stroke-width="${color === "#74adff" ? "2.8" : "2.4"}"/>`;
  };

  const renderDots = (pts: ParsedPoint[], color: string): string => {
    if (pts.length === 0) return "";
    const targetPts =
      pts.length <= 28 ? pts : [pts[0]!, pts[pts.length - 1]!];
    return targetPts
      .map(
        (p) =>
          `<rect x="${(xOfMs(p.ms) - 3).toFixed(1)}" y="${(yOfPct(p.val) - 3).toFixed(1)}" width="6" height="6" fill="${color}" stroke="#18050c" stroke-width="1"/>`
      )
      .join("");
  };

  // Ghost comparison curves
  const ghostPaths = ghostSeries
    .map((g) => {
      if (g.pts.length === 0) return "";
      if (g.pts.length === 1) {
        const y = yOfPct(g.pts[0]!.val).toFixed(1);
        return `<line x1="${PAD_L}" y1="${y}" x2="${W - PAD_R}" y2="${y}" stroke="#9e7890" stroke-opacity="0.5" stroke-width="1.5" stroke-dasharray="5 4"/>`;
      }
      const dAttr = g.pts
        .map((p, idx) => `${idx === 0 ? "M" : "L"} ${xOfMs(p.ms).toFixed(1)} ${yOfPct(p.val).toFixed(1)}`)
        .join(" ");
      return `<path d="${dAttr}" fill="none" stroke="#9e7890" stroke-width="2" stroke-dasharray="5 4"/>`;
    })
    .join("");

  // Best sportsbook dashed reference line
  let bestBookLine = "";
  if (st.primary.best) {
    const by = yOfPct(st.primary.best.imp).toFixed(1);
    const bs = getBookStyle(st.primary.best.book);
    const label =
      st.axisMode === "prob"
        ? `${bs.a} ${formatPctSummary(st.primary.best.imp)}`
        : `${bs.a} ${st.primary.best.odds}`;
    bestBookLine = `
      <line x1="${PAD_L}" y1="${by}" x2="${W - PAD_R}" y2="${by}" stroke="#ffd166" stroke-width="1.8" stroke-dasharray="6 4"/>
      <text x="${W - PAD_R - 4}" y="${Math.max(PAD_T + 12, Number(by) - 5)}" fill="#ffd166" font-family="Silkscreen, monospace" font-size="10" text-anchor="end">${esc(label)}</text>
    `;
  }

  const kalshiPath = buildPath(kalshiPts, "#56ebb0");
  const polyPath = buildPath(polyPts, "#74adff");
  const kalshiDots = polyPts.length === 0 || kalshiPts.length <= 28 ? renderDots(kalshiPts, "#56ebb0") : "";
  const polyDots = renderDots(polyPts, "#74adff");

  const svgHtml = `
    <svg id="chartSvg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      ${gridLines}
      ${catalystLines}
      ${bestBookLine}
      ${ghostPaths}
      ${kalshiPath}
      ${polyPath}
      ${kalshiDots}
      ${polyDots}
      ${xLabels}
      <line id="chartCrosshair" x1="0" y1="${PAD_T}" x2="0" y2="${H - PAD_B}" stroke="#ffeef4" stroke-width="1.5" stroke-dasharray="2 2" visibility="hidden"/>
    </svg>
  `;

  return {
    svgHtml,
    timeline,
    minMs,
    maxMs,
    spanMs,
    polyPts,
    kalshiPts,
    ghostSeries,
  };
}

function wireChartInteractions(rendered: ChartRenderResult): void {
  const chartBox = document.getElementById("chart");
  const cross = document.getElementById("chartCrosshair");
  const tip = document.getElementById("chartTooltip");
  const { timeline, minMs, spanMs, polyPts, kalshiPts, ghostSeries } = rendered;
  if (!chartBox || !cross || !tip || !state || !state.history || timeline.length === 0) return;

  const W = 780;
  const PAD_L = 54;
  const PAD_R = 20;
  const plotW = W - PAD_L - PAD_R;

  const lookupAtOrBeforeMs = (pts: ParsedPoint[], targetMs: number): number | null => {
    let found: number | null = null;
    for (const p of pts) {
      if (p.ms <= targetMs) found = p.val;
    }
    return found;
  };

  const handlePointer = (clientX: number) => {
    const st = state;
    if (!st || !st.history) return;
    const rect = chartBox.getBoundingClientRect();
    if (rect.width <= 0) return;

    const svgX = ((clientX - rect.left) / rect.width) * W;
    const clampedX = Math.max(PAD_L, Math.min(W - PAD_R, svgX));
    const ratio = (clampedX - PAD_L) / plotW;
    const targetMs = spanMs > 0 ? minMs + ratio * spanMs : minMs;

    // Snap to nearest timestamp in timeline[]
    let nearestPt = timeline[0]!;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const pt of timeline) {
      const diff = Math.abs(pt.ms - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        nearestPt = pt;
      }
    }

    const snapX =
      timeline.length <= 1 || spanMs <= 0
        ? PAD_L + plotW / 2
        : PAD_L + ((nearestPt.ms - minMs) / spanMs) * plotW;

    cross.setAttribute("x1", snapX.toFixed(1));
    cross.setAttribute("x2", snapX.toFixed(1));
    cross.setAttribute("visibility", "visible");

    const polyVal = lookupAtOrBeforeMs(polyPts, nearestPt.ms);
    const kalshiVal = lookupAtOrBeforeMs(kalshiPts, nearestPt.ms);

    const ghostLines = ghostSeries
      .map((gs) => {
        const gv = lookupAtOrBeforeMs(gs.pts, nearestPt.ms);
        return `<div style="color:#c48fa8">◌ ${esc(gs.name)}: ${esc(formatChartVal(gv, st.axisMode))}</div>`;
      })
      .join("");

    const tipTitle = formatPointLabel(nearestPt, "tip", spanMs);
    const polyRow =
      polyPts.length > 0
        ? `<div style="color:var(--cyan)">■ Poly: ${esc(formatChartVal(polyVal, st.axisMode))}</div>`
        : "";
    const kalshiRow =
      kalshiPts.length > 0
        ? `<div style="color:var(--lav)">■ Kalshi: ${esc(formatChartVal(kalshiVal, st.axisMode))}</div>`
        : "";

    tip.style.display = "block";
    const placeRight = snapX < W * 0.55;
    tip.style.left = placeRight ? "auto" : "12px";
    tip.style.right = placeRight ? "12px" : "auto";
    tip.innerHTML = `
      <div style="font-family:Silkscreen,monospace;font-size:11px;color:var(--gold);margin-bottom:3px">${esc(tipTitle)}</div>
      ${polyRow}
      ${kalshiRow}
      ${ghostLines}
    `;
  };

  chartBox.addEventListener("pointermove", (ev) => {
    handlePointer(ev.clientX);
  });

  chartBox.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    tip.style.display = "none";
  });
}

function renderModal(): void {
  const root = document.getElementById("modalRoot");
  const st = state;
  if (!root || !st) return;

  const { opts, primary, axisMode, rangeMode, loading, error } = st;
  const siblings = opts.category.contenders.filter((c) => c.id !== primary.id);
  const rendered = renderSvgChart(st);

  const favKey = makeFavKey(opts.showSlug, opts.category.slug, primary.slug);
  const watchlisted = isFavorite(favKey);

  const categoryHasBooks = opts.category.contenders.some((c) => c.best !== null);
  const bestSummary = primary.best
    ? `${badge(primary.best.book)} <strong>${esc(primary.best.odds)}</strong> (${esc(formatPctSummary(primary.best.imp))} imp)`
    : `<span class="muted-dash">no sportsbook line</span>`;

  const marketSummaryHtml = renderPrimaryMarketSummaryHtml(primary);
  const bestTail = categoryHasBooks ? `<span class="modal-best-tail">Best: ${bestSummary}</span>` : "";

  root.innerHTML = `
    <div class="modal-backdrop" id="modalBackdrop" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
      <div class="modal-card">
        <div class="modal-head">
          <div>
            <div class="modal-cat">${esc(opts.showShortName)} — ${esc(opts.category.name)}</div>
            <h3 class="modal-title" id="modalTitle">${esc(primary.name)}</h3>
            <div class="modal-subline">
              ${primary.sub ? `<span>${esc(primary.sub)}</span>` : ""}
              ${marketSummaryHtml}
              ${bestTail}
            </div>
          </div>
          <div class="modal-head-actions">
            <button
              type="button"
              class="modal-fav-btn ${watchlisted ? "is-fav" : ""}"
              id="modalFavBtn"
              aria-pressed="${watchlisted ? "true" : "false"}"
            >
              ${watchlisted ? "★ Watchlisted" : "☆ Watchlist"}
            </button>
            <button type="button" class="modal-close" id="modalCloseBtn" aria-label="Close chart modal">✕</button>
          </div>
        </div>

        <div class="modal-toolbar">
          <div class="chart-legend">
            ${primary.poly !== null || rendered.polyPts.length > 0 ? `<span class="legend-item"><span class="legend-swatch" style="background:var(--poly)"></span> Polymarket</span>` : ""}
            ${primary.kalshi !== null || rendered.kalshiPts.length > 0 ? `<span class="legend-item"><span class="legend-swatch" style="background:var(--kalshi)"></span> Kalshi</span>` : ""}
            ${primary.best ? `<span class="legend-item"><span class="legend-swatch" style="background:var(--trophy)"></span> Best Book</span>` : ""}
            <span class="legend-item"><span class="legend-swatch" style="background:#9e7890"></span> Ghost Comp</span>
          </div>
          <div class="modal-controls-right">
            <div class="seg-group" role="group" aria-label="Chart time range">
              <button type="button" class="seg-btn ${rangeMode === "48h" ? "active" : ""}" data-range="48h">48h</button>
              <button type="button" class="seg-btn ${rangeMode === "all" ? "active" : ""}" data-range="all">All</button>
            </div>
            <div class="seg-group" role="group" aria-label="Chart Y-axis mode">
              <button type="button" class="seg-btn ${axisMode === "prob" ? "active" : ""}" data-axis="prob">Probability</button>
              <button type="button" class="seg-btn ${axisMode === "american" ? "active" : ""}" data-axis="american">American</button>
            </div>
          </div>
        </div>

        <div id="chart">
          ${
            loading
              ? `<div style="display:flex;height:100%;align-items:center;justify-content:center;color:var(--mut)">loading history snapshot...</div>`
              : error
              ? `<div style="display:flex;height:100%;align-items:center;justify-content:center;color:var(--red)">${esc(error)}</div>`
              : `${rendered.svgHtml}<div id="chartTooltip" class="chart-tooltip" style="display:none"></div>`
          }
        </div>

        <div>
          <div style="color:var(--mut);font-size:13px;font-weight:600;margin-bottom:6px">Compare contenders</div>
          <div class="ghost-rail">
            <span class="ghost-chip primary">★ ${esc(primary.name)}</span>
            ${siblings
              .map(
                (sib) => `
                  <button
                    type="button"
                    class="ghost-chip num-tab ${st.ghostSlugs.has(sib.slug) ? "active" : ""}"
                    data-ghost-slug="${esc(sib.slug)}"
                  >
                    + ${esc(sib.name)} (${esc(formatPctSummary(sib.pct))})
                  </button>
                `
              )
              .join("")}
          </div>
        </div>
      </div>
    </div>
  `;

  document.getElementById("modalCloseBtn")?.addEventListener("click", closeChartModal);
  document.getElementById("modalFavBtn")?.addEventListener("click", () => {
    toggleFavorite({
      key: favKey,
      showSlug: opts.showSlug,
      showShortName: opts.showShortName,
      catSlug: opts.category.slug,
      catName: opts.category.name,
      contenderId: primary.id,
      contenderSlug: primary.slug,
      name: primary.name,
      sub: primary.sub,
      pic: primary.pic,
      img: primary.img,
    });
    renderModal();
  });
  document.getElementById("modalBackdrop")?.addEventListener("click", (ev) => {
    if (ev.target === ev.currentTarget) closeChartModal();
  });

  root.querySelectorAll<HTMLButtonElement>("button[data-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state) return;
      const next: ChartRangeMode = btn.dataset.range === "48h" ? "48h" : "all";
      if (state.rangeMode !== next) {
        state.rangeMode = next;
        renderModal();
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>("button[data-axis]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state) return;
      const next = btn.dataset.axis === "american" ? "american" : "prob";
      if (state.axisMode !== next) {
        state.axisMode = next;
        renderModal();
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>("button[data-ghost-slug]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state) return;
      const slug = btn.dataset.ghostSlug;
      if (!slug) return;
      if (state.ghostSlugs.has(slug)) {
        state.ghostSlugs.delete(slug);
      } else {
        state.ghostSlugs.add(slug);
      }
      renderModal();
    });
  });

  if (!loading && !error) {
    wireChartInteractions(rendered);
  }
}

export async function openChartModal(opts: OpenChartOptions): Promise<void> {
  const primary =
    opts.category.contenders.find((c) => c.id === opts.contenderId) ??
    opts.category.contenders[0];
  if (!primary) return;

  state = {
    opts,
    primary,
    history: null,
    loading: true,
    error: null,
    axisMode: "prob",
    rangeMode: "all",
    ghostSlugs: new Set<string>(),
  };
  renderModal();

  try {
    const history = await fetchCategoryHistory(opts.showSlug, opts.category.slug);
    if (!state || state.primary.id !== primary.id || state.opts.showSlug !== opts.showSlug) {
      return;
    }
    state.history = history;
    state.rangeMode = determineDefaultRangeMode(history);
    state.loading = false;
    renderModal();
  } catch (err) {
    if (!state) return;
    state.loading = false;
    state.error = err instanceof Error ? err.message : "Failed to load chart history";
    renderModal();
  }
}
