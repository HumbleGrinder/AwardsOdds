import {
  formatPctSummary,
  type BoardSnapshot,
  type CategoryHistory,
} from "@awardsodds/shared";
import { fetchCategoryHistory } from "./data.js";
import { esc } from "./escape.js";

export type MoverWindow = "1h" | "6h" | "24h" | "3d" | "1w";

export interface ComputedMover {
  catSlug: string;
  cat: string;
  contenderId: number;
  contenderSlug: string;
  name: string;
  pct: number;
  chg: number;
  partial?: boolean;
}

const WINDOW_MS: Record<MoverWindow, number> = {
  "1h": 3600 * 1000,
  "6h": 6 * 3600 * 1000,
  "24h": 24 * 3600 * 1000,
  "3d": 3 * 24 * 3600 * 1000,
  "1w": 7 * 24 * 3600 * 1000,
};

function parseTs(raw: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return Date.parse(`${raw}T12:00:00Z`);
  return Date.parse(raw);
}

function buildCompositePoints(
  polyRaw: Array<[string, number]>,
  kalshiRaw: Array<[string, number]>
): Array<{ ms: number; val: number }> {
  const poly = polyRaw
    .map(([r, v]) => ({ ms: parseTs(r), val: v }))
    .filter((p) => Number.isFinite(p.ms))
    .sort((a, b) => a.ms - b.ms);
  const kalshi = kalshiRaw
    .map(([r, v]) => ({ ms: parseTs(r), val: v }))
    .filter((p) => Number.isFinite(p.ms))
    .sort((a, b) => a.ms - b.ms);

  const allMs = Array.from(new Set([...poly.map((p) => p.ms), ...kalshi.map((k) => k.ms)])).sort(
    (a, b) => a - b
  );

  const out: Array<{ ms: number; val: number }> = [];
  let pi = 0;
  let ki = 0;
  let lastP: number | null = null;
  let lastK: number | null = null;

  for (const ms of allMs) {
    while (pi < poly.length && poly[pi]!.ms <= ms) {
      lastP = poly[pi]!.val;
      pi++;
    }
    while (ki < kalshi.length && kalshi[ki]!.ms <= ms) {
      lastK = kalshi[ki]!.val;
      ki++;
    }
    if (lastP !== null && lastK !== null) {
      out.push({ ms, val: (lastP + lastK) / 2 });
    } else if (lastP !== null) {
      out.push({ ms, val: lastP });
    } else if (lastK !== null) {
      out.push({ ms, val: lastK });
    }
  }
  return out;
}

export function get24hBoardMovers(board: BoardSnapshot): ComputedMover[] {
  const byCat = new Map(board.categories.map((c) => [c.slug, c]));
  const items: ComputedMover[] = [];

  for (const m of board.movers) {
    const cat = byCat.get(m.catSlug);
    const contender = cat?.contenders.find((c) => c.id === m.contenderId);
    items.push({
      catSlug: m.catSlug,
      cat: m.cat,
      contenderId: m.contenderId,
      contenderSlug: contender?.slug ?? String(m.contenderId),
      name: m.name,
      pct: contender?.pct ?? 0,
      chg: m.chg,
    });
  }

  // Pad up to 12 movers from board categories if board.movers has fewer than 12
  if (items.length < 12) {
    const seen = new Set(items.map((x) => `${x.catSlug}:${x.contenderId}`));
    const extra: ComputedMover[] = [];
    for (const cat of board.categories) {
      for (const c of cat.contenders) {
        const key = `${cat.slug}:${c.id}`;
        if (seen.has(key)) continue;
        if (Math.abs(c.chg) >= 0.1) {
          extra.push({
            catSlug: cat.slug,
            cat: cat.shortName || cat.name,
            contenderId: c.id,
            contenderSlug: c.slug,
            name: c.name,
            pct: c.pct,
            chg: c.chg,
          });
        }
      }
    }
    extra.sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg) || b.pct - a.pct);
    for (const e of extra) {
      if (items.length >= 12) break;
      items.push(e);
    }
  }

  return items.slice(0, 12);
}

const windowCache = new Map<string, ComputedMover[]>();

export async function computeMoversForWindow(
  board: BoardSnapshot,
  win: MoverWindow
): Promise<ComputedMover[]> {
  if (win === "24h") {
    return get24hBoardMovers(board);
  }

  const cacheKey = `${board.showSlug}:${board.generatedAt}:${win}`;
  const cached = windowCache.get(cacheKey);
  if (cached) return cached;

  const targetMsSpan = WINDOW_MS[win];
  const histories = await Promise.all(
    board.categories.map(async (cat) => {
      try {
        const hist = await fetchCategoryHistory(board.showSlug, cat.slug);
        return { cat, hist };
      } catch {
        return { cat, hist: null as CategoryHistory | null };
      }
    })
  );

  const computed: ComputedMover[] = [];
  for (const { cat, hist } of histories) {
    if (!hist) continue;
    for (const c of cat.contenders) {
      const s =
        hist.series[c.slug] ??
        Object.values(hist.series).find((entry) => entry.contenderId === c.id);
      if (!s) continue;

      const pts = buildCompositePoints(s.polymarket, s.kalshi);
      if (pts.length < 2) continue;

      const latest = pts[pts.length - 1]!;
      const earliest = pts[0]!;
      const targetMs = latest.ms - targetMsSpan;
      const partial = earliest.ms > targetMs + 3600 * 1000;

      let baseline = earliest;
      for (const pt of pts) {
        if (pt.ms <= targetMs) {
          baseline = pt;
        } else {
          break;
        }
      }

      const delta = Number((c.pct - baseline.val).toFixed(1));
      if (Math.abs(delta) >= 0.1) {
        computed.push({
          catSlug: cat.slug,
          cat: cat.shortName || cat.name,
          contenderId: c.id,
          contenderSlug: c.slug,
          name: c.name,
          pct: c.pct,
          chg: delta,
          partial,
        });
      }
    }
  }

  computed.sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg) || b.pct - a.pct);
  const top = computed.slice(0, 12);
  windowCache.set(cacheKey, top);
  return top;
}

function formatMoverDelta(chg: number): string {
  if (chg >= 0.05) return `<span class="chg-up">▲ +${chg.toFixed(1)}%</span>`;
  if (chg <= -0.05) return `<span class="chg-down">▼ ${chg.toFixed(1)}%</span>`;
  return `<span class="chg-flat">0.0%</span>`;
}

export function mountMoversDrawer(
  drawerRoot: HTMLElement,
  board: BoardSnapshot,
  onSelectMover: (catSlug: string, contenderId: number) => void
): void {
  let activeWin: MoverWindow = "24h";
  let expanded = false;
  let currentList: ComputedMover[] = get24hBoardMovers(board);
  let loading = false;

  const render = () => {
    const allPartial = currentList.length > 0 && currentList.every((m) => m.partial);
    const note = loading ? "loading..." : allPartial ? "since launch" : "";

    drawerRoot.innerHTML = `
      <section class="movers-drawer" aria-label="Market movers">
        <div class="movers-bar">
          <div class="movers-bar-left">
            <span class="movers-title">MOVERS</span>
            <div class="movers-win-group" role="group" aria-label="Movers timeframe">
              ${(["1h", "6h", "24h", "3d", "1w"] as MoverWindow[])
                .map(
                  (w) => `
                    <button
                      type="button"
                      class="mwin-btn ${w === activeWin ? "active" : ""}"
                      data-mwin="${w}"
                    >
                      ${w.toUpperCase()}
                    </button>
                  `
                )
                .join("")}
            </div>
            ${note ? `<span class="movers-note">${esc(note)}</span>` : ""}
          </div>
          ${
            currentList.length > 4
              ? `<button type="button" class="mexpand-btn" data-mexpand>${expanded ? "▲ COLLAPSE" : `▼ EXPAND (${currentList.length})`}</button>`
              : ""
          }
        </div>
        <div class="movers-grid num-tab ${expanded ? "is-expanded" : "is-collapsed"}">
          ${
            currentList.length === 0
              ? `<div class="movers-empty">No notable movement in this window yet</div>`
              : currentList
                  .map((m) => {
                    const dirCls = m.chg >= 0.05 ? "is-up" : m.chg <= -0.05 ? "is-down" : "";
                    return `
                      <button
                        type="button"
                        class="mchip ${dirCls}"
                        data-mover-cat="${esc(m.catSlug)}"
                        data-mover-cid="${m.contenderId}"
                      >
                        <div class="mchip-top">
                          <span class="mchip-name">${esc(m.name)}</span>
                          <span class="mchip-delta">${formatMoverDelta(m.chg)}</span>
                        </div>
                        <div class="mchip-bot">
                          <span class="mchip-cat">${esc(m.cat)}</span>
                          <span class="mchip-pct">${esc(formatPctSummary(m.pct))}</span>
                        </div>
                      </button>
                    `;
                  })
                  .join("")
          }
        </div>
      </section>
    `;

    drawerRoot.querySelectorAll<HTMLButtonElement>("[data-mwin]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = (btn.dataset.mwin as MoverWindow) ?? "24h";
        if (next === activeWin) return;
        activeWin = next;
        if (next === "24h") {
          loading = false;
          currentList = get24hBoardMovers(board);
          render();
          return;
        }
        loading = true;
        render();
        void computeMoversForWindow(board, next).then((list) => {
          if (activeWin !== next) return;
          loading = false;
          currentList = list;
          render();
        });
      });
    });

    drawerRoot.querySelector<HTMLButtonElement>("[data-mexpand]")?.addEventListener("click", () => {
      expanded = !expanded;
      render();
    });

    drawerRoot.querySelectorAll<HTMLButtonElement>("[data-mover-cat]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const catSlug = chip.dataset.moverCat;
        const cid = Number(chip.dataset.moverCid ?? "0");
        if (catSlug) onSelectMover(catSlug, cid);
      });
    });
  };

  render();
}
