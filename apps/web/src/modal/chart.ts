import { pctToAm, type CategoryBoard, type CategoryHistory, type ContenderItem } from "@awardsodds/shared";
import { badge, getBookStyle } from "../lib/books.js";
import { fetchCategoryHistory } from "../lib/data.js";
import { esc } from "../lib/escape.js";

type ChartAxisMode = "prob" | "american";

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
  return `${pct.toFixed(1)}%`;
}

function renderSvgChart(st: ModalState): { svgHtml: string; dates: string[] } {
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
      dates: [],
      svgHtml: `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"></svg>`,
    };
  }

  const primarySeries =
    hist.series[st.primary.slug] ??
    Object.values(hist.series).find((s) => s.contenderId === st.primary.id);

  // Collect sorted unique date domain across primary + active ghosts
  const dateSet = new Set<string>();
  for (const [d] of primarySeries?.polymarket ?? []) dateSet.add(d);
  for (const [d] of primarySeries?.kalshi ?? []) dateSet.add(d);
  for (const ghostSlug of st.ghostSlugs) {
    const gs = hist.series[ghostSlug];
    for (const [d] of gs?.polymarket ?? []) dateSet.add(d);
  }

  const dates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));
  if (dates.length === 0) {
    const fallbackDay = hist.generatedAt.slice(0, 10);
    dates.push(fallbackDay);
  }

  const minMs = Date.parse(`${dates[0]!}T00:00:00Z`);
  const maxMsRaw = Date.parse(`${dates[dates.length - 1]!}T00:00:00Z`);
  const spanMs = Math.max(24 * 3600 * 1000, maxMsRaw - minMs);

  const xOfDate = (dateStr: string): number => {
    if (dates.length === 1) return PAD_L + plotW / 2;
    const ms = Date.parse(`${dateStr}T00:00:00Z`);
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
        <text x="${PAD_L - 8}" y="${Number(y) + 4}" fill="#c48fa8" font-family="VT323, monospace" font-size="15" text-anchor="end">${esc(label)}</text>
      `;
    })
    .join("");

  // X-axis labels (start, middle, end)
  const xLabelIndices =
    dates.length <= 2
      ? dates.map((_, i) => i)
      : [0, Math.floor((dates.length - 1) / 2), dates.length - 1];
  const xLabels = Array.from(new Set(xLabelIndices))
    .map((idx) => {
      const d = dates[idx]!;
      const x = xOfDate(d).toFixed(1);
      return `<text x="${x}" y="${H - 8}" fill="#c48fa8" font-family="VT323, monospace" font-size="15" text-anchor="middle">${esc(d.slice(5))}</text>`;
    })
    .join("");

  // Vertical catalyst markers strictly within charted historical date range [minMs, maxMsRaw]
  const catalystLines = hist.catalysts
    .filter((c) => {
      const ms = Date.parse(`${c.date}T00:00:00Z`);
      return Number.isFinite(ms) && ms >= minMs && ms <= maxMsRaw;
    })
    .map((c, idx) => {
      const xNum = xOfDate(c.date);
      const x = xNum.toFixed(1);
      const nearRight = xNum > W * 0.72;
      const textX = (nearRight ? xNum - 4 : xNum + 4).toFixed(1);
      const anchor = nearRight ? "end" : "start";
      const textY = PAD_T + 12 + (idx % 3) * 14;
      return `
        <line x1="${x}" y1="${PAD_T}" x2="${x}" y2="${H - PAD_B}" stroke="#ff6ec7" stroke-opacity="0.45" stroke-width="1.5" stroke-dasharray="3 3"/>
        <text x="${textX}" y="${textY}" fill="#ff6ec7" font-family="VT323, monospace" font-size="14" text-anchor="${anchor}">${esc(c.label)}</text>
      `;
    })
    .join("");

  const buildPath = (pts: Array<[string, number]>): string => {
    if (pts.length === 0) return "";
    if (pts.length === 1) {
      const x = xOfDate(pts[0]![0]).toFixed(1);
      const y = yOfPct(pts[0]![1]).toFixed(1);
      return `M ${PAD_L} ${y} L ${x} ${y}`;
    }
    return pts
      .map(([d, p], idx) => `${idx === 0 ? "M" : "L"} ${xOfDate(d).toFixed(1)} ${yOfPct(p).toFixed(1)}`)
      .join(" ");
  };

  // Ghost comparison curves
  const ghostPaths = Array.from(st.ghostSlugs)
    .map((slug) => {
      const gs = hist.series[slug];
      if (!gs || gs.polymarket.length === 0) return "";
      const dAttr = buildPath(gs.polymarket);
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
        ? `${bs.a} ${Math.round(st.primary.best.imp)}%`
        : `${bs.a} ${st.primary.best.odds}`;
    bestBookLine = `
      <line x1="${PAD_L}" y1="${by}" x2="${W - PAD_R}" y2="${by}" stroke="#6ef3c5" stroke-width="1.8" stroke-dasharray="6 4"/>
      <text x="${W - PAD_R - 4}" y="${ Math.max(PAD_T + 12, Number(by) - 5) }" fill="#6ef3c5" font-family="Silkscreen, monospace" font-size="10" text-anchor="end">${esc(label)}</text>
    `;
  }

  const kalshiPath = primarySeries?.kalshi.length
    ? `<path d="${buildPath(primarySeries.kalshi)}" fill="none" stroke="#c4b5fd" stroke-width="2.2"/>`
    : "";

  const polyPath = primarySeries?.polymarket.length
    ? `<path d="${buildPath(primarySeries.polymarket)}" fill="none" stroke="#7dd3fc" stroke-width="2.8"/>`
    : "";

  const polyDots = (primarySeries?.polymarket ?? [])
    .map(
      ([d, p]) =>
        `<rect x="${(xOfDate(d) - 3).toFixed(1)}" y="${(yOfPct(p) - 3).toFixed(1)}" width="6" height="6" fill="#7dd3fc" stroke="#1b060f" stroke-width="1"/>`
    )
    .join("");

  const svgHtml = `
    <svg id="chartSvg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      ${gridLines}
      ${catalystLines}
      ${bestBookLine}
      ${ghostPaths}
      ${kalshiPath}
      ${polyPath}
      ${polyDots}
      ${xLabels}
      <line id="chartCrosshair" x1="0" y1="${PAD_T}" x2="0" y2="${H - PAD_B}" stroke="#ffeef4" stroke-width="1.5" stroke-dasharray="2 2" visibility="hidden"/>
    </svg>
  `;

  return { svgHtml, dates };
}

function wireChartInteractions(dates: string[]): void {
  const chartBox = document.getElementById("chart");
  const cross = document.getElementById("chartCrosshair");
  const tip = document.getElementById("chartTooltip");
  if (!chartBox || !cross || !tip || !state || !state.history || dates.length === 0) return;

  const W = 780;
  const PAD_L = 54;
  const PAD_R = 20;
  const plotW = W - PAD_L - PAD_R;

  const minMs = Date.parse(`${dates[0]!}T00:00:00Z`);
  const maxMsRaw = Date.parse(`${dates[dates.length - 1]!}T00:00:00Z`);
  const spanMs = Math.max(24 * 3600 * 1000, maxMsRaw - minMs);

  const lookupAtOrBefore = (pts: Array<[string, number]>, targetDate: string): number | null => {
    let found: number | null = null;
    for (const [d, val] of pts) {
      if (d <= targetDate) found = val;
    }
    return found;
  };

  const handlePointer = (clientX: number) => {
    if (!state || !state.history) return;
    const rect = chartBox.getBoundingClientRect();
    if (rect.width <= 0) return;

    const svgX = ((clientX - rect.left) / rect.width) * W;
    const clampedX = Math.max(PAD_L, Math.min(W - PAD_R, svgX));
    const ratio = (clampedX - PAD_L) / plotW;
    const targetMs = minMs + ratio * spanMs;

    // Snap to nearest date in dates[]
    let nearestDate = dates[0]!;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const d of dates) {
      const diff = Math.abs(Date.parse(`${d}T00:00:00Z`) - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        nearestDate = d;
      }
    }

    const snapX =
      dates.length === 1
        ? PAD_L + plotW / 2
        : PAD_L + ((Date.parse(`${nearestDate}T00:00:00Z`) - minMs) / spanMs) * plotW;

    cross.setAttribute("x1", snapX.toFixed(1));
    cross.setAttribute("x2", snapX.toFixed(1));
    cross.setAttribute("visibility", "visible");

    const primarySeries =
      state.history.series[state.primary.slug] ??
      Object.values(state.history.series).find((s) => s.contenderId === state.primary.id);

    const polyVal = lookupAtOrBefore(primarySeries?.polymarket ?? [], nearestDate);
    const kalshiVal = lookupAtOrBefore(primarySeries?.kalshi ?? [], nearestDate);

    const ghostLines = Array.from(state.ghostSlugs)
      .map((slug) => {
        const gs = state!.history!.series[slug];
        if (!gs) return "";
        const gv = lookupAtOrBefore(gs.polymarket, nearestDate);
        return `<div style="color:#c48fa8">◌ ${esc(gs.name)}: ${esc(formatChartVal(gv, state!.axisMode))}</div>`;
      })
      .join("");

    tip.style.display = "block";
    const placeRight = snapX < W * 0.55;
    tip.style.left = placeRight ? "auto" : "12px";
    tip.style.right = placeRight ? "12px" : "auto";
    tip.innerHTML = `
      <div style="font-family:Silkscreen,monospace;font-size:11px;color:var(--gold);margin-bottom:3px">${esc(nearestDate)}</div>
      <div style="color:var(--cyan)">■ Poly: ${esc(formatChartVal(polyVal, state.axisMode))}</div>
      <div style="color:var(--lav)">■ Kalshi: ${esc(formatChartVal(kalshiVal, state.axisMode))}</div>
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
  if (!root || !state) return;

  const { opts, primary, axisMode, loading, error } = state;
  const siblings = opts.category.contenders.filter((c) => c.id !== primary.id);
  const { svgHtml, dates } = renderSvgChart(state);

  const bestSummary = primary.best
    ? `${badge(primary.best.book)} <strong>${esc(primary.best.odds)}</strong> (${Math.round(primary.best.imp)}% imp)`
    : `<span class="muted-dash">no sportsbook line</span>`;

  root.innerHTML = `
    <div class="modal-backdrop" id="modalBackdrop" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
      <div class="modal-card">
        <div class="modal-head">
          <div>
            <div class="modal-cat">★ ${esc(opts.showShortName)} · ${esc(opts.category.name)}</div>
            <h3 class="modal-title" id="modalTitle">${esc(primary.name)}</h3>
            <div style="color:var(--mut)">${esc(primary.sub || "market history")} · Poly ${Math.round(primary.pct)}% · Best: ${bestSummary}</div>
          </div>
          <button type="button" class="modal-close" id="modalCloseBtn" aria-label="Close chart modal">✕</button>
        </div>

        <div class="modal-toolbar">
          <div class="chart-legend">
            <span class="legend-item"><span class="legend-swatch" style="background:var(--cyan)"></span> Polymarket</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--lav)"></span> Kalshi</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--gold)"></span> Best Book</span>
            <span class="legend-item"><span class="legend-swatch" style="background:#9e7890"></span> Ghost Comp</span>
          </div>
          <div class="seg-group" role="group" aria-label="Chart Y-axis mode">
            <button type="button" class="seg-btn ${axisMode === "prob" ? "active" : ""}" data-axis="prob">Probability</button>
            <button type="button" class="seg-btn ${axisMode === "american" ? "active" : ""}" data-axis="american">American</button>
          </div>
        </div>

        <div id="chart">
          ${
            loading
              ? `<div style="display:flex;height:100%;align-items:center;justify-content:center;color:var(--mut)">loading history snapshot...</div>`
              : error
              ? `<div style="display:flex;height:100%;align-items:center;justify-content:center;color:var(--red)">${esc(error)}</div>`
              : `${svgHtml}<div id="chartTooltip" class="chart-tooltip" style="display:none"></div>`
          }
        </div>

        <div>
          <div style="color:var(--mut);font-size:16px;margin-bottom:6px">&gt; compare ghost nominees (dashed #9e7890):</div>
          <div class="ghost-rail">
            <span class="ghost-chip primary">★ ${esc(primary.name)}</span>
            ${siblings
              .map(
                (sib) => `
                  <button
                    type="button"
                    class="ghost-chip ${state!.ghostSlugs.has(sib.slug) ? "active" : ""}"
                    data-ghost-slug="${esc(sib.slug)}"
                  >
                    + ${esc(sib.name)} (${Math.round(sib.pct)}%)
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
  document.getElementById("modalBackdrop")?.addEventListener("click", (ev) => {
    if (ev.target === ev.currentTarget) closeChartModal();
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
    wireChartInteractions(dates);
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
    ghostSlugs: new Set<string>(),
  };
  renderModal();

  try {
    const history = await fetchCategoryHistory(opts.showSlug, opts.category.slug);
    if (!state || state.primary.id !== primary.id || state.opts.showSlug !== opts.showSlug) {
      return;
    }
    state.history = history;
    state.loading = false;
    renderModal();
  } catch (err) {
    if (!state) return;
    state.loading = false;
    state.error = err instanceof Error ? err.message : "Failed to load chart history";
    renderModal();
  }
}
