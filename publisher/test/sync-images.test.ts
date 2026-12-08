import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  loadMediaManifest,
  resolveVerifiedContenderMedia,
  saveMediaManifest,
} from "../src/media-manifest.js";
import {
  pickBestBackdrop,
  pickBestMovieMatch,
  pickBestPersonMatch,
  pickBestPoster,
  syncMediaForContenders,
} from "../src/sync-images.js";

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awardsodds-tmdb-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("TMDB matching heuristics", () => {
  it("prefers 2026 release over older same-title movies", () => {
    const picked = pickBestMovieMatch("The Odyssey", [
      {
        id: 101,
        title: "The Odyssey",
        release_date: "1997-05-18",
        poster_path: "/old.jpg",
        popularity: 45,
      },
      {
        id: 202,
        title: "The Odyssey",
        release_date: "2026-07-17",
        poster_path: "/new.jpg",
        popularity: 30,
      },
    ]);
    expect(picked?.id).toBe(202);
  });

  it("prefers Acting/Directing exact name match for people", () => {
    const picked = pickBestPersonMatch("Christopher Nolan", [
      {
        id: 1,
        name: "Christopher Nolan",
        known_for_department: "Sound",
        profile_path: null,
        popularity: 1,
      },
      {
        id: 525,
        name: "Christopher Nolan",
        known_for_department: "Directing",
        profile_path: "/nolan.jpg",
        popularity: 40,
      },
    ]);
    expect(picked?.id).toBe(525);
  });

  it("picks highest-voted English poster and textless 16:9 backdrop", () => {
    const poster = pickBestPoster(
      [
        {
          file_path: "/fr.jpg",
          iso_639_1: "fr",
          aspect_ratio: 0.667,
          width: 2000,
          height: 3000,
          vote_average: 6,
          vote_count: 20,
        },
        {
          file_path: "/en-top.jpg",
          iso_639_1: "en",
          aspect_ratio: 0.667,
          width: 2000,
          height: 3000,
          vote_average: 5.5,
          vote_count: 15,
        },
      ],
      "/fallback.jpg"
    );
    expect(poster).toBe("/en-top.jpg");

    const backdrop = pickBestBackdrop(
      [
        {
          file_path: "/en-bd.jpg",
          iso_639_1: "en",
          aspect_ratio: 1.778,
          width: 1920,
          height: 1080,
          vote_average: 5.8,
          vote_count: 20,
        },
        {
          file_path: "/clean-bd.jpg",
          iso_639_1: null,
          aspect_ratio: 1.778,
          width: 1920,
          height: 1080,
          vote_average: 5.4,
          vote_count: 8,
        },
      ],
      "/fallback-bd.jpg"
    );
    expect(backdrop).toBe("/clean-bd.jpg");
  });
});

describe("syncMediaForContenders & backdrop rollback", () => {
  it("downloads posters, isolated backdrops, and headshots, and degrades cleanly when backdrops dir is deleted", async () => {
    const tmp = makeTempDir();
    const manifestPath = path.join(tmp, "media-manifest.json");
    const publicDir = path.join(tmp, "public");

    let apiCalls = 0;
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith("https://api.themoviedb.org/3/search/movie")) {
        apiCalls++;
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 999,
                title: "The Odyssey",
                release_date: "2026-07-17",
                poster_path: "/odyssey-poster.jpg",
                backdrop_path: "/odyssey-bd.jpg",
                popularity: 50,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.startsWith("https://api.themoviedb.org/3/movie/999/images")) {
        apiCalls++;
        return new Response(
          JSON.stringify({
            id: 999,
            posters: [
              {
                file_path: "/odyssey-poster.jpg",
                iso_639_1: "en",
                aspect_ratio: 0.667,
                width: 2000,
                height: 3000,
                vote_average: 5.6,
                vote_count: 10,
              },
            ],
            backdrops: [
              {
                file_path: "/odyssey-bd.jpg",
                iso_639_1: null,
                aspect_ratio: 1.778,
                width: 1920,
                height: 1080,
                vote_average: 5.7,
                vote_count: 12,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.startsWith("https://api.themoviedb.org/3/search/person")) {
        apiCalls++;
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 525,
                name: "Christopher Nolan",
                known_for_department: "Directing",
                profile_path: "/nolan.jpg",
                popularity: 60,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.startsWith("https://image.tmdb.org/t/p/")) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const targets = [
      { kind: "movie" as const, slug: "the-odyssey", name: "The Odyssey" },
      { kind: "person" as const, slug: "christopher-nolan", name: "Christopher Nolan" },
    ];

    const first = await syncMediaForContenders(targets, {
      token: "test-token",
      manifestPath,
      publicDir,
      delayMs: 0,
      fetchImpl: fakeFetch,
    });

    expect(first.summary.synced).toBe(2);
    expect(first.summary.backdropsDownloaded).toBe(1);
    expect(fs.existsSync(path.join(publicDir, "images/movies/the-odyssey.jpg"))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, "images/backdrops/the-odyssey.jpg"))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, "images/people/christopher-nolan.jpg"))).toBe(true);

    // Second run skips both cached entries without any new TMDB API calls
    const callsBeforeSecond = apiCalls;
    const second = await syncMediaForContenders(targets, {
      token: "test-token",
      manifestPath,
      publicDir,
      delayMs: 0,
      fetchImpl: fakeFetch,
    });
    expect(second.summary.skipped).toBe(2);
    expect(apiCalls).toBe(callsBeforeSecond);

    // Verify manifest resolution includes both poster & backdrop
    const manifest = loadMediaManifest(manifestPath);
    const fullMedia = resolveVerifiedContenderMedia(
      "the-odyssey",
      false,
      null,
      null,
      manifest,
      publicDir
    );
    expect(fullMedia.img).toBe("/images/movies/the-odyssey.jpg");
    expect(fullMedia.backdrop).toBe("/images/backdrops/the-odyssey.jpg");

    // Nuke isolated backdrops directory -> resolver cleanly omits backdrop while keeping 2:3 poster
    fs.rmSync(path.join(publicDir, "images/backdrops"), { recursive: true, force: true });
    const afterNuke = resolveVerifiedContenderMedia(
      "the-odyssey",
      false,
      null,
      null,
      manifest,
      publicDir
    );
    expect(afterNuke.img).toBe("/images/movies/the-odyssey.jpg");
    expect(afterNuke.backdrop).toBeUndefined();
  });

  it("respects manual tmdbId overrides and --no-backdrops", async () => {
    const tmp = makeTempDir();
    const manifestPath = path.join(tmp, "media-manifest.json");
    const publicDir = path.join(tmp, "public");

    saveMediaManifest(
      {
        version: 1,
        movies: {
          digger: {
            tmdbId: 77777,
            name: "Digger",
            status: "manual",
          },
        },
        people: {},
      },
      manifestPath
    );

    const requestedUrls: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("/movie/77777/images")) {
        return new Response(
          JSON.stringify({
            id: 77777,
            posters: [
              {
                file_path: "/digger.jpg",
                iso_639_1: "en",
                aspect_ratio: 0.667,
                width: 1000,
                height: 1500,
                vote_average: 5,
                vote_count: 1,
              },
            ],
            backdrops: [
              {
                file_path: "/digger-bd.jpg",
                iso_639_1: null,
                aspect_ratio: 1.778,
                width: 1920,
                height: 1080,
                vote_average: 5,
                vote_count: 1,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.startsWith("https://image.tmdb.org/t/p/")) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    };

    const res = await syncMediaForContenders(
      [{ kind: "movie", slug: "digger", name: "Digger" }],
      {
        token: "test-token",
        includeBackdrops: false,
        manifestPath,
        publicDir,
        delayMs: 0,
        fetchImpl: fakeFetch,
      }
    );

    expect(res.summary.synced).toBe(1);
    expect(res.summary.backdropsDownloaded).toBe(0);
    // Should NOT have called /search/movie because tmdbId was manually pinned
    expect(requestedUrls.some((u) => u.includes("/search/movie"))).toBe(false);
    expect(fs.existsSync(path.join(publicDir, "images/movies/digger.jpg"))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, "images/backdrops/digger.jpg"))).toBe(false);
  });
});
