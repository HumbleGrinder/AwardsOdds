import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAdminServer } from "../src/admin/server.js";
import { loadMediaManifest, saveMediaManifest } from "../src/media-manifest.js";

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awardsodds-admin-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Admin UI server", () => {
  it("serves status, media list, saves cropped JPEGs + originals, and proxies image URLs", async () => {
    const tmp = makeTempDir();
    const manifestPath = path.join(tmp, "media-manifest.json");
    const publicDir = path.join(tmp, "public");
    const originalsDir = path.join(tmp, "originals");

    saveMediaManifest(
      {
        version: 1,
        movies: {
          "i-play-rocky": { name: "I Play Rocky", status: "not_found" },
        },
        people: {
          "javier-calvo-and-javier-ambrossi": {
            name: "Javier Calvo & Javier Ambrossi",
            status: "missing_image",
          },
        },
      },
      manifestPath
    );

    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const fakeOrig = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10, 0xff, 0xd9]);

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === "https://example.com/poster.jpg") {
        return new Response(fakeOrig, {
          status: 200,
          headers: { "Content-Type": "image/jpeg" },
        });
      }
      if (url === "https://example.com/not-an-image") {
        return new Response("hello", {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const server = createAdminServer({
      manifestPath,
      publicDir,
      originalsDir,
      fetchImpl: fakeFetch,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. GET /api/status
      const statusRes = await fetch(`${base}/api/status`);
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as {
        mediaCounts: { total: number; missing: number };
      };
      expect(statusJson.mediaCounts.total).toBeGreaterThanOrEqual(2);
      expect(statusJson.mediaCounts.missing).toBeGreaterThanOrEqual(2);

      // 2. POST /api/media/fetch-url (valid image + rejected text)
      const fetchOk = await fetch(`${base}/api/media/fetch-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/poster.jpg" }),
      });
      expect(fetchOk.status).toBe(200);
      const fetchOkJson = (await fetchOk.json()) as { dataUrl: string };
      expect(fetchOkJson.dataUrl).toBe(`data:image/jpeg;base64,${fakeOrig.toString("base64")}`);

      const fetchBad = await fetch(`${base}/api/media/fetch-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/not-an-image" }),
      });
      expect(fetchBad.status).toBe(400);

      // 3. POST /api/media/crop
      const cropRes = await fetch(`${base}/api/media/crop`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "movie",
          slug: "i-play-rocky",
          name: "I Play Rocky",
          tmdbId: 123456,
          jpegBase64: `data:image/jpeg;base64,${fakeJpeg.toString("base64")}`,
          originalBase64: `data:image/jpeg;base64,${fakeOrig.toString("base64")}`,
        }),
      });
      expect(cropRes.status).toBe(200);

      // Verify cropped file, preserved original, and manifest entry
      expect(fs.readFileSync(path.join(publicDir, "images/movies/i-play-rocky.jpg"))).toEqual(
        fakeJpeg
      );
      expect(fs.readFileSync(path.join(originalsDir, "movies/i-play-rocky.jpg"))).toEqual(
        fakeOrig
      );
      const updatedManifest = loadMediaManifest(manifestPath);
      expect(updatedManifest.movies["i-play-rocky"]?.status).toBe("manual");
      expect(updatedManifest.movies["i-play-rocky"]?.tmdbId).toBe(123456);
      expect(updatedManifest.movies["i-play-rocky"]?.path).toBe("/images/movies/i-play-rocky.jpg");

      // Verify GET /api/media/original returns preserved uncropped original
      const origRes = await fetch(`${base}/api/media/original?kind=movie&slug=i-play-rocky`);
      expect(origRes.status).toBe(200);
      expect(Buffer.from(await origRes.arrayBuffer())).toEqual(fakeOrig);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
