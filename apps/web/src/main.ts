import type { BoardSnapshot } from "@awardsodds/shared";
import {
  fetchBoardSnapshot,
  fetchNominationsSnapshot,
  fetchShowsIndex,
} from "./lib/data.js";
import { esc } from "./lib/escape.js";
import { closeChartModal, initChartModalGlobalEvents } from "./modal/chart.js";
import { startRouter, type RouteMatch } from "./router.js";
import { renderBoardPage } from "./views/board.js";
import { renderFavoritesPage } from "./views/favorites.js";
import { renderFullTablePage } from "./views/fulltable.js";
import { renderHubView } from "./views/hub.js";
import { renderNominationsPage } from "./views/nominations.js";

function renderErrorScreen(container: HTMLElement, title: string, detail: string): void {
  document.title = `${title} — awardsodds.com`;
  container.innerHTML = `
    <div class="page-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <div class="topbar-left">
            <a class="brand" href="/" data-nav>awards odds dot com<span class="cursor-block">▮</span></a>
          </div>
          <div class="topbar-right">
            <a class="goldbtn" href="/" data-nav>← back to shows</a>
          </div>
        </div>
      </header>
      <main class="wrap">
        <div class="error-card">
          <h1 style="margin:0 0 8px;font-family:Silkscreen,monospace;font-size:20px;color:var(--red)">
            ${esc(title)}
          </h1>
          <p style="margin:0 0 16px;color:var(--txt)">${esc(detail)}</p>
          <a class="goldbtn" href="/" data-nav>▶ return to shows</a>
        </div>
      </main>
      <footer class="site-footer">
        Come On You Spurs — imagery via TMDB
      </footer>
    </div>
  `;
}

async function fetchAllLiveBoards(slugs: string[]): Promise<Map<string, BoardSnapshot>> {
  const map = new Map<string, BoardSnapshot>();
  await Promise.all(
    slugs.map(async (slug) => {
      try {
        const b = await fetchBoardSnapshot(slug);
        map.set(slug, b);
      } catch {
        // Ignore unavailable board snapshot gracefully
      }
    })
  );
  return map;
}

async function handleRoute(route: RouteMatch): Promise<void> {
  const appEl = document.getElementById("app");
  if (!appEl) return;

  closeChartModal();

  try {
    if (route.kind === "hub") {
      const showsIndex = await fetchShowsIndex();
      const liveSlugs = showsIndex.shows
        .filter((s) => s.status !== "upcoming")
        .map((s) => s.slug);
      const boardsByShow = await fetchAllLiveBoards(liveSlugs);
      renderHubView(appEl, showsIndex, boardsByShow);
      return;
    }

    if (route.kind === "favorites") {
      const showsIndex = await fetchShowsIndex();
      const liveSlugs = showsIndex.shows
        .filter((s) => s.status !== "upcoming")
        .map((s) => s.slug);
      const boardsByShow = await fetchAllLiveBoards(liveSlugs);
      renderFavoritesPage(appEl, showsIndex, boardsByShow);
      return;
    }

    if (route.kind === "board") {
      const [showsIndex, board] = await Promise.all([
        fetchShowsIndex(),
        fetchBoardSnapshot(route.showSlug),
      ]);
      renderBoardPage(appEl, board, showsIndex, route.view);
      return;
    }

    if (route.kind === "table") {
      const [showsIndex, board] = await Promise.all([
        fetchShowsIndex(),
        fetchBoardSnapshot(route.showSlug),
      ]);
      renderFullTablePage(appEl, board, showsIndex);
      return;
    }

    if (route.kind === "nominations") {
      const [showsIndex, nomBoard] = await Promise.all([
        fetchShowsIndex(),
        fetchNominationsSnapshot(route.showSlug),
      ]);
      renderNominationsPage(appEl, nomBoard, showsIndex, route.builder);
      return;
    }

    renderErrorScreen(
      appEl,
      "404 — BOARD NOT FOUND",
      `No board lives at '${route.path}'. Pick an active award show from the hub.`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unexpected snapshot error";
    renderErrorScreen(appEl, "BOARD UNAVAILABLE", msg);
  }
}

initChartModalGlobalEvents();
startRouter(handleRoute);
