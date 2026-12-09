import { formatPctSummary, type ShowSummary, type ShowsIndex } from "@awardsodds/shared";
import { getBookStyle } from "../lib/books.js";
import { esc } from "../lib/escape.js";
import {
  formatCeremonyDate,
  formatLiveHubCountdown,
  formatSmartAge,
} from "../lib/time.js";
import { registerRouteCleanup } from "../router.js";

function statusLabel(status: ShowSummary["status"]): string {
  if (status === "live") return "LIVE";
  if (status === "archived") return "FINAL";
  return "SOON";
}

function renderShowCard(show: ShowSummary, now: Date): string {
  const isEnterable = show.status !== "upcoming";
  const countdownText = formatLiveHubCountdown(show.ceremonyDate, now);
  const ceremonyStr = formatCeremonyDate(show.ceremonyDate);

  let pulseHtml = "";
  if (show.status === "upcoming") {
    pulseHtml = `
      <div class="pulse-box">
        <div class="pulse-row"><span>${esc(show.subtitle || "film categories only")}</span></div>
        <div class="pulse-row" style="color:var(--mut)"><span>waiting for markets &amp; books to open</span></div>
      </div>
    `;
  } else {
    const leaderText = show.headline
      ? `★ Leader: <strong class="pulse-highlight">${esc(show.headline.leader)} · ${esc(formatPctSummary(show.headline.pct))}</strong>`
      : `★ Leader: <span class="muted-dash">—</span>`;

    const outlierBookAbbr = show.topOutlier ? getBookStyle(show.topOutlier.book).a : "";
    const outlierText = show.topOutlier
      ? `💸 Top outlier: <strong class="pulse-highlight">${esc(show.topOutlier.odds)} ${esc(outlierBookAbbr)} · ${show.topOutlier.off.toFixed(1)}% off poly</strong>`
      : `💸 Top outlier: <span class="muted-dash">awaiting sportsbooks</span>`;

    const updatedAge = formatSmartAge(show.generatedAt, now);

    pulseHtml = `
      <div class="pulse-box">
        <div class="pulse-row">
          <span>🎬 ${show.categoryCount} film categories tracked</span>
          <span style="color:var(--mut)">⟳ updated ${esc(updatedAge)}</span>
        </div>
        <div class="pulse-row"><span>${leaderText}</span></div>
        <div class="pulse-row"><span>${outlierText}</span></div>
      </div>
    `;
  }

  const isOscars = show.slug === "oscars";
  const nomBtnHtml =
    isEnterable && (show.hasNominations || isOscars)
      ? `<a class="enter-btn secondary" href="/${esc(show.slug)}/nominations" data-nav id="enter-${esc(show.slug)}-noms">★ NOMINATIONS &amp; SLATE BUILDER →</a>`
      : "";

  const actionHtml = isEnterable
    ? `<div class="hub-card-actions"><a class="enter-btn ${isOscars ? "marquee-btn" : ""}" href="/${esc(show.slug)}" data-nav id="enter-${esc(show.slug)}">▶ ${isOscars ? "ENTER OSCARS BOARD" : "ENTER BOARD"}</a>${nomBtnHtml}</div>`
    : `<button type="button" class="enter-btn locked" disabled>LOCKED · OPENING SOON</button>`;

  const marqueeEyebrow = isOscars
    ? `<div class="marquee-eyebrow">★ THE MAIN EVENT · 99TH ACADEMY AWARDS</div>`
    : "";

  return `
    <article class="show-card ${show.status === "live" ? "is-live" : ""} ${isOscars ? "is-marquee" : ""}" data-show-card="${esc(show.slug)}">
      <span class="vf-corner c-tl"></span>
      <span class="vf-corner c-tr"></span>
      <span class="vf-corner c-bl"></span>
      <span class="vf-corner c-br"></span>

      ${marqueeEyebrow}

      <div class="show-card-head">
        <div>
          <h2 class="show-card-title">${esc(show.name)}</h2>
          <p class="show-card-sub">${esc(show.subtitle)}</p>
        </div>
        <span class="status-tag ${esc(show.status)}">${statusLabel(show.status)}</span>
      </div>

      <div class="countdown-box">
        <span class="countdown-val" data-countdown-date="${esc(show.ceremonyDate)}">${esc(countdownText)}</span>
        <span class="countdown-date">${esc(ceremonyStr)}</span>
      </div>

      ${pulseHtml}
      ${actionHtml}
    </article>
  `;
}

export function renderHubView(container: HTMLElement, showsIndex: ShowsIndex): void {
  document.title = "awardsodds.com · select board";

  const now = new Date();
  const soonestLive = [...showsIndex.shows]
    .filter((s) => s.status === "live")
    .sort((a, b) => a.ceremonyDate.localeCompare(b.ceremonyDate))[0];

  // Place precursor shows (Critics Choice, Golden Globes) in the top 2-col row,
  // and feature the Oscars as a supersized full-width marquee card at the bottom.
  const orderedHubShows = [
    ...showsIndex.shows.filter((s) => s.slug !== "oscars"),
    ...showsIndex.shows.filter((s) => s.slug === "oscars"),
  ];

  const quickJumpHtml = soonestLive
    ? `<a class="goldbtn" href="/${esc(soonestLive.slug)}" data-nav id="hubQuickJumpBtn">▶ ${esc(soonestLive.shortName.toLowerCase())} →</a>`
    : "";

  container.innerHTML = `
    <div class="page-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <div class="topbar-left">
            <a class="brand" href="/" data-nav id="hubBrandLink">sup dude<span class="cursor-block">▮</span></a>
          </div>
          <div class="topbar-right">
            <span class="meta-pill muted">99th awards season</span>
            ${quickJumpHtml}
          </div>
        </div>
      </header>

      <main class="wrap">
        <section class="hub-hero">
          <h1 class="hub-title">AWARDS ODDS · SELECT BOARD</h1>
          <p class="hub-sub">&gt; real-money markets vs sportsbooks. pick a show, spot the misprices.</p>
        </section>

        <section class="hub-grid" aria-label="Award shows">
          ${orderedHubShows.map((s) => renderShowCard(s, now)).join("")}
        </section>
      </main>

      <footer class="site-footer">
        awardsodds.com · v5.2 pixel era · made for free by a dude. it works though. · imagery via TMDB
      </footer>
    </div>
  `;

  // Tick live countdowns every 15 seconds cleanly
  const timer = window.setInterval(() => {
    const tickNow = new Date();
    container.querySelectorAll<HTMLElement>("[data-countdown-date]").forEach((el) => {
      const cDate = el.dataset.countdownDate;
      if (cDate) {
        el.textContent = formatLiveHubCountdown(cDate, tickNow);
      }
    });
  }, 15_000);

  registerRouteCleanup(() => {
    window.clearInterval(timer);
  });
}
