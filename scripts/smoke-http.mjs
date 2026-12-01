import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
const catalog = JSON.parse(
  readFileSync(new URL("../src/data/catalog.json", import.meta.url), "utf8"),
);
const port = 3012;
const server = spawn(process.execPath, ["scripts/serve.mjs"], {
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("HTTP smoke server did not start.")), 10000);
    server.stdout.on("data", (chunk) => {
      if (chunk.toString().includes("Local:")) {
        clearTimeout(timeout);
        resolve();
      }
    });
    server.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`HTTP server exited ${code}`));
    });
    server.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
  const paths = [
    "/",
    "/races/",
    "/guides/",
    "/about/",
    "/ratings/",
    "/ratings/notebook/",
    "/ratings/process/",
    "/ratings/feedback/",
    "/privacy/",
    "/guides/choose-your-first-10k/",
    "/guides/race-registration-checklist/",
    "/guides/compare-half-marathons/",
    ...catalog
      .filter((r) => r.publication === "published" && r.verification === "verified")
      .map((r) => `/races/${r.date.slice(0, 4)}/${r.slug}/`),
  ];
  const englishPaths = paths.map((path) => `/en${path}`);
  for (const path of [...paths, ...englishPaths]) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method: "HEAD" });
    if (response.status !== 200)
      throw new Error(`${path}: expected 200, received ${response.status}`);
    if (!(response.headers.get("content-type") ?? "").includes("text/html"))
      throw new Error(`${path}: wrong content type`);
  }
  const photo = await fetch(`http://127.0.0.1:${port}/images/home/harbour-run-360.webp`, {
    method: "HEAD",
  });
  if (photo.status !== 200 || photo.headers.get("content-type") !== "image/webp")
    throw new Error("Responsive WebP images must be served with image/webp.");
  const missing = await fetch(`http://127.0.0.1:${port}/missing-race/`, { method: "HEAD" });
  if (missing.status !== 404) throw new Error("Missing routes must return 404.");
  const privatePaths = [
    "/drafts/",
    "/race-monitoring/",
    "/race-detail/?race=schkm-youth-2027",
    "/api/content/monitoring/sync",
    "/research/",
    "/api/content/drafts/save",
    "/api/batches",
    "/.editorial-private/content-management/manual.sqlite",
    "/.editorial-private/research/comments/manual.sqlite",
    "/scripts/import-threads.mjs",
  ];
  for (const path of privatePaths) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    if (response.status !== 404)
      throw new Error(`${path}: private workspace must not be served by the website.`);
  }
  const post = await fetch(`http://127.0.0.1:${port}/`, { method: "POST" });
  if (post.status !== 405) throw new Error("Static preview must reject POST.");
  console.log(
    `HTTP smoke passed: ${paths.length + englishPaths.length} page routes return 200; ${privatePaths.length} private workspace paths return 404; WebP, 404 and 405 handling verified.`,
  );
} finally {
  server.kill();
}
