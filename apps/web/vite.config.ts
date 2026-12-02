import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function githubPagesCleanRoutesPlugin(): Plugin {
  return {
    name: "awardsodds-github-pages-clean-routes",
    apply: "build",
    closeBundle() {
      const distDir = path.resolve(__dirname, "dist");
      const indexHtmlPath = path.join(distDir, "index.html");
      if (!fs.existsSync(indexHtmlPath)) return;

      const html = fs.readFileSync(indexHtmlPath, "utf8");

      // Collect core slugs + any additional slugs present in public/data/shows.json
      const slugs = new Set<string>(["critics-choice", "oscars"]);
      const showsJsonPath = path.resolve(__dirname, "public/data/shows.json");
      if (fs.existsSync(showsJsonPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(showsJsonPath, "utf8")) as {
            shows?: Array<{ slug?: string }>;
          };
          for (const show of parsed.shows ?? []) {
            if (show.slug) slugs.add(show.slug);
          }
        } catch {
          // Keep default slugs if shows.json cannot be parsed
        }
      }

      for (const slug of slugs) {
        const showRouteDir = path.join(distDir, slug);
        const tableRouteDir = path.join(distDir, slug, "table");
        fs.mkdirSync(showRouteDir, { recursive: true });
        fs.mkdirSync(tableRouteDir, { recursive: true });
        fs.writeFileSync(path.join(showRouteDir, "index.html"), html, "utf8");
        fs.writeFileSync(path.join(tableRouteDir, "index.html"), html, "utf8");
      }

      // Emit 404.html SPA fallback for future shows added dynamically
      fs.writeFileSync(path.join(distDir, "404.html"), html, "utf8");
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
