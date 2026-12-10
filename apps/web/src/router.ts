export type BoardViewMode = "cinema" | "terminal";

export type RouteMatch =
  | { kind: "hub" }
  | { kind: "favorites" }
  | { kind: "board"; showSlug: string; view: BoardViewMode }
  | { kind: "table"; showSlug: string }
  | { kind: "nominations"; showSlug: string; builder: boolean }
  | { kind: "notfound"; path: string };

export function normalizePath(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  const stripped = pathname.replace(/\/+$/, "");
  return stripped || "/";
}

export function parseRoute(pathname: string, search: string): RouteMatch {
  const cleanPath = normalizePath(pathname);
  if (cleanPath === "/" || cleanPath === "/index.html") {
    return { kind: "hub" };
  }
  if (cleanPath === "/favorites") {
    return { kind: "favorites" };
  }

  const segments = cleanPath.split("/").filter(Boolean);
  const params = new URLSearchParams(search);
  const viewParam = params.get("view");
  const view: BoardViewMode = viewParam === "terminal" ? "terminal" : "cinema";

  if (segments.length === 1) {
    const slug = segments[0]!;
    if (/^[a-z0-9-]+$/i.test(slug)) {
      return { kind: "board", showSlug: slug.toLowerCase(), view };
    }
  }

  if (segments.length === 2 && segments[1] === "table") {
    const slug = segments[0]!;
    if (/^[a-z0-9-]+$/i.test(slug)) {
      return { kind: "table", showSlug: slug.toLowerCase() };
    }
  }

  if (segments.length === 2 && segments[1] === "nominations") {
    const slug = segments[0]!;
    if (/^[a-z0-9-]+$/i.test(slug)) {
      return {
        kind: "nominations",
        showSlug: slug.toLowerCase(),
        builder: params.get("mode") === "builder",
      };
    }
  }

  return { kind: "notfound", path: cleanPath };
}

type RouteListener = (route: RouteMatch) => void | Promise<void>;

let activeCleanup: (() => void) | null = null;
let routeListener: RouteListener | null = null;

export function registerRouteCleanup(fn: () => void): void {
  activeCleanup = fn;
}

function runCleanup(): void {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
}

export function navigate(href: string, opts?: { replace?: boolean }): void {
  const url = new URL(href, window.location.origin);
  const cleanPathname = normalizePath(url.pathname);
  const target = `${cleanPathname}${url.search}${url.hash}`;

  if (opts?.replace) {
    window.history.replaceState(null, "", target);
  } else {
    window.history.pushState(null, "", target);
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }

  runCleanup();
  if (routeListener) {
    void routeListener(parseRoute(cleanPathname, url.search));
  }
}

export function setBoardViewQueryParam(view: BoardViewMode): void {
  const url = new URL(window.location.href);
  url.pathname = normalizePath(url.pathname);
  url.searchParams.set("view", view);
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

export function setNominationsBuilderQueryParam(active: boolean): void {
  const url = new URL(window.location.href);
  url.pathname = normalizePath(url.pathname);
  if (active) {
    url.searchParams.set("mode", "builder");
  } else {
    url.searchParams.delete("mode");
  }
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

export function startRouter(listener: RouteListener): void {
  routeListener = listener;

  // Normalize trailing slash on initial load cleanly
  const initialClean = normalizePath(window.location.pathname);
  if (window.location.pathname !== initialClean) {
    window.history.replaceState(
      null,
      "",
      `${initialClean}${window.location.search}${window.location.hash}`
    );
  }

  window.addEventListener("popstate", () => {
    runCleanup();
    void listener(parseRoute(window.location.pathname, window.location.search));
  });

  document.addEventListener("click", (ev) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) {
      return;
    }
    const target = (ev.target as HTMLElement | null)?.closest("a[data-nav]") as HTMLAnchorElement | null;
    if (!target) return;
    const href = target.getAttribute("href");
    if (!href || href.startsWith("http") || href.startsWith("mailto:")) return;
    ev.preventDefault();
    navigate(href);
  });

  void listener(parseRoute(window.location.pathname, window.location.search));
}
