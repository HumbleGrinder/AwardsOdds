import {
  fetchBoardSnapshot,
  fetchNominationsSnapshot,
  fetchShowsIndex,
} from "./lib/data.js";
import { esc } from "./lib/escape.js";
import { closeChartModal, initChartModalGlobalEvents } from "./modal/chart.js";
import { startRouter, type RouteMatch } from "./router.js";
import { renderBoardPage } from "./views/board.js";
import { renderFullTablePage } from "./views/fulltable.js";
import { renderHubView } from "./views/hub.js";
import { renderNominationsPage } from "./views/nominations.js";

function renderErrorScreen(container: HTMLElement, title: string, detail: string): void {
  document.title = `${title} · awardsodds.com`;
  container.innerHTML = `
    <div class="page-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <div class="topbar-left">
            <a class="brand" href="/" data-nav>sup dude<span class="cursor-block">▮</span></a>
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
          <a class="goldbtn" href="/" data-nav>▶ return to select board</a>
        </div>
      </main>
      <footer class="site-footer">
        awardsodds.com · v5.2 pixel era · made for free by a dude. it works though.
      </footer>
    </div>
  `;
}

async function handleRoute(route: RouteMatch): Promise<void> {
  const appEl = document.getElementById("app");
  if (!appEl) return;

  closeChartModal();

  try {
    if (route.kind === "hub") {
      const showsIndex = await fetchShowsIndex();
      renderHubView(appEl, showsIndex);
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
      "404 · BOARD NOT FOUND",
      `No board lives at '${route.path}'. Pick an active award show from the hub.`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unexpected snapshot error";
    renderErrorScreen(appEl, "BOARD UNAVAILABLE", msg);
  }
}

initChartModalGlobalEvents();
startRouter(handleRoute);
