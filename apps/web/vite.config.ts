import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import type {
  BoardSnapshot,
  NominationsSnapshot,
  ShowSummary,
  ShowsIndex,
} from "@awardsodds/shared";
import {
  buildFavoritesSeo,
  buildShowBoardSeo,
  buildShowNominationsSeo,
  injectRouteSeoIntoHtml,
} from "./src/lib/seo.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function githubPagesCleanRoutesPlugin(): Plugin {
  return {
    name: "awardsodds-github-pages-clean-routes",
    apply: "build",
    closeBundle() {
      const distDir = path.resolve(__dirname, "dist");
      const indexHtmlPath = path.join(distDir, "index.html");
      if (!fs.existsSync(indexHtmlPath)) return;

      const baseHtml = fs.readFileSync(indexHtmlPath, "utf8");
      const dataDir = path.resolve(__dirname, "public/data");

      const slugs = new Set<string>(["critics-choice", "golden-globes", "oscars"]);
      const summaryBySlug = new Map<string, ShowSummary>();

      const showsJsonPath = path.join(dataDir, "shows.json");
      if (fs.existsSync(showsJsonPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(showsJsonPath, "utf8")) as ShowsIndex;
          for (const show of parsed.shows ?? []) {
            if (show.slug) {
              slugs.add(show.slug);
              summaryBySlug.set(show.slug, show);
            }
          }
        } catch {
          // Keep default slugs if shows.json cannot be parsed
        }
      }

      for (const slug of slugs) {
        let board: BoardSnapshot | null = null;
        const boardPath = path.join(dataDir, slug, "board.json");
        if (fs.existsSync(boardPath)) {
          try {
            board = JSON.parse(fs.readFileSync(boardPath, "utf8")) as BoardSnapshot;
          } catch {
            board = null;
          }
        }

        const summary = summaryBySlug.get(slug) ?? null;
        const boardHtml = injectRouteSeoIntoHtml(
          baseHtml,
          buildShowBoardSeo(slug, board, summary, false)
        );
        const tableHtml = injectRouteSeoIntoHtml(
          baseHtml,
          buildShowBoardSeo(slug, board, summary, true)
        );

        const showRouteDir = path.join(distDir, slug);
        const tableRouteDir = path.join(distDir, slug, "table");
        fs.mkdirSync(showRouteDir, { recursive: true });
        fs.mkdirSync(tableRouteDir, { recursive: true });
        fs.writeFileSync(path.join(showRouteDir, "index.html"), boardHtml, "utf8");
        fs.writeFileSync(path.join(tableRouteDir, "index.html"), tableHtml, "utf8");

        const nomPath = path.join(dataDir, slug, "nominations.json");
        if (slug === "oscars" || fs.existsSync(nomPath)) {
          let nomBoard: NominationsSnapshot | null = null;
          if (fs.existsSync(nomPath)) {
            try {
              nomBoard = JSON.parse(fs.readFileSync(nomPath, "utf8")) as NominationsSnapshot;
            } catch {
              nomBoard = null;
            }
          }
          const nomHtml = injectRouteSeoIntoHtml(
            baseHtml,
            buildShowNominationsSeo(slug, nomBoard, summary)
          );
          const nomRouteDir = path.join(distDir, slug, "nominations");
          fs.mkdirSync(nomRouteDir, { recursive: true });
          fs.writeFileSync(path.join(nomRouteDir, "index.html"), nomHtml, "utf8");
        }
      }

      // Emit /favorites clean-URL route
      const favHtml = injectRouteSeoIntoHtml(baseHtml, buildFavoritesSeo());
      const favDir = path.join(distDir, "favorites");
      fs.mkdirSync(favDir, { recursive: true });
      fs.writeFileSync(path.join(favDir, "index.html"), favHtml, "utf8");

      // Emit 404.html SPA fallback for future shows added dynamically
      fs.writeFileSync(path.join(distDir, "404.html"), baseHtml, "utf8");
    },
  };
}

export default defineConfig({
  base: "/",
  plugins: [githubPagesCleanRoutesPlugin()],
  resolve: {
    alias: {
      "@awardsodds/shared": path.resolve(__dirname, "../../packages/shared/src/index.ts"),
    },
  },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
  },
});
