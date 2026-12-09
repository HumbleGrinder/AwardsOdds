import { esc } from "./escape.js";

/**
 * Locked Placeholder Rule (Section 2.3):
 * Lightweight inline SVG pixel-art portrait (`headshot(i)` + cycling CSS `FILTERS`
 * + `image-rendering: pixelated`) for person categories, and wine gradient
 * typographic box (`phbg` / `phbox`) for film categories. Zero external photo fetching.
 */
export const FILTERS: readonly string[] = [
  "none",
  "hue-rotate(38deg) saturate(1.15)",
  "hue-rotate(150deg) saturate(1.1)",
  "hue-rotate(215deg) saturate(1.2)",
  "hue-rotate(285deg) saturate(1.15)",
  "hue-rotate(330deg) contrast(1.08)",
];

export function getPortraitFilter(i: number): string {
  const idx = Math.abs(Math.trunc(i)) % FILTERS.length;
  return FILTERS[idx] ?? "none";
}

export function headshot(i: number): string {
  const variant = Math.abs(Math.trunc(i)) % 4;
  const filterCss = getPortraitFilter(i);

  let hairLayer = `
    <rect x="5" y="2" width="6" height="2" fill="#ff6ec7"/>
    <rect x="4" y="3" width="8" height="2" fill="#ff6ec7"/>
    <rect x="4" y="5" width="1" height="3" fill="#b83b87"/>
    <rect x="11" y="5" width="1" height="3" fill="#b83b87"/>
  `;
  if (variant === 1) {
    // Swept curls + pixel specs
    hairLayer = `
      <rect x="4" y="2" width="8" height="2" fill="#6ef3c5"/>
      <rect x="3" y="3" width="10" height="2" fill="#6ef3c5"/>
      <rect x="3" y="5" width="2" height="5" fill="#3da582"/>
      <rect x="11" y="5" width="2" height="5" fill="#3da582"/>
      <rect x="5" y="6" width="2" height="2" fill="none" stroke="#ffeef4" stroke-width="1"/>
      <rect x="9" y="6" width="2" height="2" fill="none" stroke="#ffeef4" stroke-width="1"/>
    `;
  } else if (variant === 2) {
    // Classic tuxedo side-part
    hairLayer = `
      <rect x="4" y="2" width="7" height="2" fill="#c4b5fd"/>
      <rect x="4" y="4" width="5" height="1" fill="#c4b5fd"/>
      <rect x="11" y="3" width="1" height="3" fill="#8e7cc3"/>
    `;
  } else if (variant === 3) {
    // Long gala waves
    hairLayer = `
      <rect x="4" y="2" width="8" height="2" fill="#7dd3fc"/>
      <rect x="3" y="4" width="2" height="7" fill="#3898c7"/>
      <rect x="11" y="4" width="2" height="7" fill="#3898c7"/>
    `;
  }

  return `<svg class="pixel-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges" style="filter:${filterCss}" aria-hidden="true">
    <rect width="16" height="16" fill="#1d0610"/>
    <rect x="1" y="1" width="14" height="1" fill="#3a1224"/>
    <rect x="2" y="12" width="12" height="4" fill="#3a1224"/>
    <rect x="3" y="11" width="10" height="5" fill="#4f1b35"/>
    <rect x="6" y="11" width="4" height="5" fill="#ffeef4"/>
    <rect x="7" y="12" width="2" height="3" fill="#ff6ec7"/>
    <rect x="6" y="9" width="4" height="2" fill="#e5b5c9"/>
    <rect x="5" y="4" width="6" height="6" fill="#ffd6e6"/>
    <rect x="6" y="6" width="1" height="1" fill="#230912"/>
    <rect x="9" y="6" width="1" height="1" fill="#230912"/>
    <rect x="7" y="8" width="2" height="1" fill="#b85d82"/>
    ${hairLayer}
  </svg>`;
}

export function filmMonogram(title: string): string {
  const words = title
    .replace(/^(the|a|an)\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "FLM";
  if (words.length === 1) return words[0]!.slice(0, 3).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

/**
 * Single kill-switch for 16:9 movie hero backdrops.
 * Set to `false` (and optionally delete `apps/web/public/images/backdrops/`)
 * to immediately fall back to framed 2:3 movie posters on all film hero stages.
 */
export const USE_HERO_BACKDROPS = false;

export function renderHeroVisual(
  name: string,
  pic: boolean,
  seedIdx: number,
  img?: string,
  backdrop?: string
): string {
  if (pic) {
    if (img) {
      return `<div class="hero-art-layer"><div class="hero-portrait-box is-photo"><img class="hero-photo hero-photo-person" src="${esc(img)}" alt="${esc(name)}" loading="eager" decoding="async" /></div></div>`;
    }
    return `<div class="hero-art-layer"><div class="hero-portrait-box">${headshot(seedIdx)}</div></div>`;
  }

  if (USE_HERO_BACKDROPS && backdrop) {
    return `<div class="hero-backdrop-layer"><img class="hero-backdrop-img" src="${esc(backdrop)}" alt="${esc(name)}" loading="eager" decoding="async" /></div>`;
  }

  if (img) {
    return `<div class="phbg" aria-hidden="true"><div class="phbg-watermark">${esc(name)}</div></div><div class="hero-art-layer"><div class="hero-poster-box"><img class="hero-photo hero-photo-poster" src="${esc(img)}" alt="${esc(name)} poster" loading="eager" decoding="async" /></div></div>`;
  }

  return `<div class="phbg" aria-hidden="true"><div class="phbg-watermark">${esc(name)}</div></div>`;
}

export function renderMiniAvatar(
  name: string,
  pic: boolean,
  seedIdx: number,
  img?: string
): string {
  if (img) {
    return `<div class="scell-avatar"><img class="scell-avatar-img ${pic ? "is-person" : "is-movie"}" src="${esc(img)}" alt="" loading="lazy" decoding="async" /></div>`;
  }
  if (pic) {
    return `<div class="scell-avatar">${headshot(seedIdx)}</div>`;
  }
  return `<div class="scell-avatar"><div class="phbox">${esc(filmMonogram(name))}</div></div>`;
}
