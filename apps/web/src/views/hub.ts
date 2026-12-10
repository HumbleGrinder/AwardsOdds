import {
  formatPctSummary,
  type BoardSnapshot,
  type CategoryBoard,
  type ContenderItem,
  type ShowSummary,
  type ShowsIndex,
} from "@awardsodds/shared";
import { renderExchangeSplitsHtml } from "../lib/books.js";
import { esc } from "../lib/escape.js";
import { getFavoritesCount, onFavoritesChange } from "../lib/favorites.js";
import {
  formatCeremonyDate,
  formatLiveHubCountdown,
  formatSmartAge,
} from "../lib/time.js";
import { registerRouteCleanup } from "../router.js";

const HUB_LOGOS: Record<string, { src: string; cls: string }> = {
  "critics-choice": { src: "/images/logos/critics-choice.png", cls: "logo-cc" },
  "golden-globes": { src: "/images/logos/golden-globes.png", cls: "logo-gg" },
  oscars: { src: "/images/logos/oscars.png", cls: "logo-osc" },
};

function cleanShowTitle(show: ShowSummary): string {
  if (show.slug === "critics-choice") return "Critics Choice";
  if (show.slug === "golden-globes") return "Golden Globes";
  if (show.slug === "oscars") return "Oscars";
  return show.shortName || show.name;
}

function statusLabel(status: ShowSummary["status"], isOscars: boolean): string {
  if (isOscars && status === "live") return "MAIN EVENT";
  if (status === "live") return "LIVE";
  if (status === "archived") return "FINAL";
  return "SOON";
}

interface LiquidDiscrepancy {
  name: string;
  catName: string;
  poly: number;
  kalshi: number;
  gap: number;
}

/**
 * Liquid-filtered Top Discrepancy between Polymarket and Kalshi:
 * Excludes dead/illiquid books (e.g. Polymarket 50% empty-book mids) by requiring
 * healthy category probability sums (80%–130% on both exchanges) and max >= 10%.
 */
function findLiquidTopDiscrepancy(board: BoardSnapshot | null): LiquidDiscrepancy | null {
  if (!board) return null;
  let best: LiquidDiscrepancy | null = null;

  for (const cat of board.categories) {
    let polySum = 0;
    let kalshiSum = 0;
    for (const c of cat.contenders) {
      if (c.poly !== null) polySum += c.poly;
      if (c.kalshi !== null) kalshiSum += c.kalshi;
    }
    if (polySum < 80 || polySum > 130 || kalshiSum < 80 || kalshiSum > 130) {
      continue;
    }

    for (const c of cat.contenders) {
      if (c.poly === null || c.kalshi === null) continue;
      if (Math.max(c.poly, c.kalshi) < 10) continue;
      // Guard against dead Polymarket 49.5–50.5% mid when Kalshi is thin
      if (c.poly >= 49.5 && c.poly <= 50.5 && c.kalshi < 15) continue;

      const gap = Math.abs(c.poly - c.kalshi);
      if (gap < 2.0) continue;
      if (!best || gap > best.gap) {
        best = {
          name: c.name,
          catName: cat.shortName || cat.name,
          poly: c.poly,
          kalshi: c.kalshi,
          gap,
        };
      }
    }
  }
  return best;
}

function renderRaceRow(c: ContenderItem, idx: number): string {
  const isLeader = idx === 0;
  const width = Math.max(3, Math.min(100, Math.round(c.pct)));
  return `
    <div class="hub-race-row ${isLeader ? "is-leader" : ""}">
      <div class="hub-race-top">
        <div class="hub-race-name-wrap">
          <span class="hub-race-rank num-tab">#${idx + 1}</span>
          <span class="hub-race-title">${esc(c.name)}</span>
        </div>
        <div class="hub-race-nums num-tab">
          ${renderExchangeSplitsHtml(c.poly, c.kalshi)}
          <span class="hub-race-pct">${esc(formatPctSummary(c.pct))}</span>
        </div>
      </div>
      <div class="hub-race-track"><div class="hub-race-fill" style="width:${width}%"></div></div>
    </div>
  `;
}

function renderGgSubbox(label: string, cat: CategoryBoard | undefined): string {
  const top1 = cat?.contenders[0];
  const top2 = cat?.contenders[1];
  if (!top1) return "";
  const w = Math.max(3, Math.min(100, Math.round(top1.pct)));
  return `
    <div class="gg-subbox">
      <div class="gg-subbox-head">
        <span>${esc(label)}</span>
        ${renderExchangeSplitsHtml(top1.poly, top1.kalshi)}
      </div>
      <div class="gg-subbox-lead">
        <span class="gg-subbox-name">#1 ${esc(top1.name)}</span>
        <span class="gg-subbox-pct">${esc(formatPctSummary(top1.pct))}</span>
      </div>
      <div class="hub-race-track"><div class="hub-race-fill is-accent" style="width:${w}%"></div></div>
      ${
        top2
          ? `<div class="gg-subbox-runner"><span>#2 ${esc(top2.name)}</span><span>${esc(formatPctSummary(top2.pct))}</span></div>`
          : ""
      }
    </div>
  `;
}

function renderDiscrepancyBar(disc: LiquidDiscrepancy | null): string {
  if (!disc) return "";
  return `
    <div class="discrepancy-bar num-tab">
      <div class="disc-left">
        <span class="disc-kicker">Top Discrepancy</span>
        <div class="disc-who">
          <span class="disc-name">${esc(disc.name)}</span>
          <span class="disc-cat">${esc(disc.catName)}</span>
        </div>
      </div>
      <div class="disc-right">
        <span class="disc-gap">${disc.gap.toFixed(1)}pt gap</span>
        <div class="disc-quotes">${renderExchangeSplitsHtml(disc.poly, disc.kalshi)}</div>
      </div>
    </div>
  `;
}

function renderShowCard(
  show: ShowSummary,
  board: BoardSnapshot | null,
  now: Date
): string {
  const isEnterable = show.status !== "upcoming";
  const isOscars = show.slug === "oscars";
  const isGg = show.slug === "golden-globes";
  const countdownText = formatLiveHubCountdown(show.ceremonyDate, now);
  const ceremonyStr = formatCeremonyDate(show.ceremonyDate);
  const updatedAge = formatSmartAge(board?.generatedAt ?? show.generatedAt, now);
  const logo = HUB_LOGOS[show.slug];
  const logoHtml = logo
    ? `<img class="card-logo-bg ${logo.cls}" src="${esc(logo.src)}" alt="" aria-hidden="true" />`
    : "";

  const disc = findLiquidTopDiscrepancy(board);

  let racePanelHtml = "";
  if (isGg && board) {
    const dramaCat =
      board.categories.find((c) => c.slug.includes("drama")) ?? board.categories[0];
    const comedyCat =
      board.categories.find(
        (c) => c.slug.includes("comedy") || c.slug.includes("musical")
      ) ?? board.categories[1];
    racePanelHtml = `
      <div class="hub-race-panel">
        <div class="hub-panel-kicker">Best Picture</div>
        <div class="gg-dual-grid num-tab">
          ${renderGgSubbox("DRAMA", dramaCat)}
          ${renderGgSubbox("COMEDY / MUSICAL", comedyCat)}
        </div>
      </div>
    `;
  } else if (board) {
    const bp =
      board.categories.find((c) => c.slug === "best-picture") ?? board.categories[0];
    const limit = isOscars ? 4 : 3;
    const rows = (bp?.contenders ?? []).slice(0, limit);
    racePanelHtml = `
      <div class="hub-race-panel">
        <div class="hub-panel-kicker">${esc(bp?.name ?? "Best Picture")}</div>
        <div class="hub-race-rows">
          ${rows.map((c, i) => renderRaceRow(c, i)).join("")}
        </div>
      </div>
    `;
  } else if (show.headline) {
    racePanelHtml = `
      <div class="hub-race-panel">
        <div class="hub-panel-kicker">Best Picture</div>
        <div class="hub-race-rows">
          <div class="hub-race-row is-leader">
            <div class="hub-race-top">
              <div class="hub-race-name-wrap">
                <span class="hub-race-rank num-tab">#1</span>
                <span class="hub-race-title">${esc(show.headline.leader)}</span>
              </div>
              <div class="hub-race-nums num-tab">
                <span class="hub-race-pct">${esc(formatPctSummary(show.headline.pct))}</span>
              </div>
            </div>
            <div class="hub-race-track"><div class="hub-race-fill" style="width:${Math.max(3, Math.min(100, Math.round(show.headline.pct)))}%"></div></div>
          </div>
        </div>
      </div>
    `;
  }

  const nomBtnHtml =
    isEnterable && (show.hasNominations || isOscars)
      ? `<a class="enter-btn secondary" href="/${esc(show.slug)}/nominations" data-nav id="enter-${esc(show.slug)}-noms">★ NOMINATIONS &amp; SLATE</a>`
      : "";

  const enterLabel = isOscars
    ? "▶ ENTER OSCARS BOARD"
    : `▶ ENTER ${cleanShowTitle(show).toUpperCase()}`;

  const actionHtml = isEnterable
    ? `<div class="hub-card-actions ${isOscars ? "is-marquee-actions" : ""}"><a class="enter-btn ${isOscars ? "marquee-btn" : ""}" href="/${esc(show.slug)}" data-nav id="enter-${esc(show.slug)}">${esc(enterLabel)}</a>${nomBtnHtml}</div>`
    : `<button type="button" class="enter-btn locked" disabled>OPENING SOON</button>`;

  if (isOscars) {
    return `
      <article class="show-card is-live is-marquee" data-show-card="${esc(show.slug)}">
        <span class="vf-corner c-tl"></span>
        <span class="vf-corner c-tr"></span>
        <span class="vf-corner c-bl"></span>
        <span class="vf-corner c-br"></span>
        ${logoHtml}

        <div class="card-content">
          <div class="show-card-head">
            <div>
              <h2 class="show-card-title">${esc(cleanShowTitle(show))}</h2>
              <div class="card-meta-row num-tab">Updated ${esc(updatedAge)}</div>
            </div>
            <span class="status-tag is-gold">${statusLabel(show.status, true)}</span>
          </div>

          <div class="marquee-split">
            ${racePanelHtml}
            <div class="marquee-right-col">
              <div class="countdown-box num-tab">
                <div>
                  <div class="cd-label">Ceremony — ${esc(ceremonyStr)}</div>
                  <span class="countdown-val" data-countdown-date="${esc(show.ceremonyDate)}">${esc(countdownText)}</span>
                </div>
              </div>
              ${renderDiscrepancyBar(disc)}
              ${actionHtml}
            </div>
          </div>
        </div>
      </article>
    `;
  }

  return `
    <article class="show-card ${show.status === "live" ? "is-live" : ""}" data-show-card="${esc(show.slug)}">
      <span class="vf-corner c-tl"></span>
      <span class="vf-corner c-tr"></span>
      <span class="vf-corner c-bl"></span>
      <span class="vf-corner c-br"></span>
      ${logoHtml}

      <div class="card-content">
        <div class="show-card-head">
          <div>
            <h2 class="show-card-title">${esc(cleanShowTitle(show))}</h2>
            <div class="card-meta-row num-tab">Updated ${esc(updatedAge)}</div>
          </div>
          <span class="status-tag ${esc(show.status)}">${statusLabel(show.status, false)}</span>
        </div>

        <div class="countdown-box num-tab">
          <span class="countdown-val" data-countdown-date="${esc(show.ceremonyDate)}">${esc(countdownText)}</span>
          <span class="countdown-date">${esc(ceremonyStr)}</span>
        </div>

        ${racePanelHtml}
        ${renderDiscrepancyBar(disc)}
        ${actionHtml}
      </div>
    </article>
  `;
}

export function renderHubView(
  container: HTMLElement,
  showsIndex: ShowsIndex,
  boardsByShow: Map<string, BoardSnapshot> = new Map()
): void {
  document.title = "awardsodds.com";

  const now = new Date();
  const soonestLive = [...showsIndex.shows]
    .filter((s) => s.status === "live")
    .sort((a, b) => a.ceremonyDate.localeCompare(b.ceremonyDate))[0];

  const orderedHubShows = [
    ...showsIndex.shows.filter((s) => s.slug !== "oscars"),
    ...showsIndex.shows.filter((s) => s.slug === "oscars"),
  ];

  const quickJumpHtml = soonestLive
    ? `<a class="goldbtn" href="/${esc(soonestLive.slug)}" data-nav id="hubQuickJumpBtn">▶ ${esc(cleanShowTitle(soonestLive).toLowerCase())} →</a>`
    : "";

  container.innerHTML = `
    <div class="page-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <div class="topbar-left">
            <a class="brand" href="/" data-nav id="hubBrandLink">awards odds dot com<span class="cursor-block">▮</span></a>
          </div>
          <div class="topbar-right">
            <span class="meta-pill muted">99th Season</span>
            <a class="watchlist-nav-pill" href="/favorites" data-nav id="hubWatchlistLink">★ Watchlist <span class="num-tab" data-fav-count>${getFavoritesCount()}</span></a>
            ${quickJumpHtml}
          </div>
        </div>
      </header>

      <main class="wrap">
        <section class="hub-grid" aria-label="Award shows">
          ${orderedHubShows
            .map((s) => renderShowCard(s, boardsByShow.get(s.slug) ?? null, now))
            .join("")}
        </section>
      </main>

      <footer class="site-footer">
        Come On You Spurs — imagery via TMDB
      </footer>
    </div>
  `;

  const timer = window.setInterval(() => {
    const tickNow = new Date();
    container.querySelectorAll<HTMLElement>("[data-countdown-date]").forEach((el) => {
      const cDate = el.dataset.countdownDate;
      if (cDate) {
        el.textContent = formatLiveHubCountdown(cDate, tickNow);
      }
    });
  }, 15_000);

  const unsubFav = onFavoritesChange((count) => {
    container.querySelectorAll<HTMLElement>("[data-fav-count]").forEach((el) => {
      el.textContent = String(count);
    });
  });

  registerRouteCleanup(() => {
    window.clearInterval(timer);
    unsubFav();
  });
}
