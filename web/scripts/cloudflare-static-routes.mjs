/**
 * Second step of `build:cloudflare`. vinext prerenders pages only, so the other outputs that depend on
 * nothing but the repository are rendered once here, by the built Worker on workerd, and saved as
 * static assets: the blog share images (too much CPU to draw per request), the feed, sitemap and robots.
 * Then the built Worker config is told to serve those paths from the assets, without running the Worker.
 */
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const WORKER = ".cloudflare/output/v1/workers/default";
const ASSETS = join(WORKER, "assets");
const PORT = 8798;
const ORIGIN = `http://127.0.0.1:${PORT}`;

const { routes } = JSON.parse(readFileSync("dist/server/vinext-prerender.json", "utf8"));
const posts = routes.map((route) => route.path ?? "").filter((path) => /^\/pt\/blog\/[^/]+$/.test(path));
if (posts.length === 0) throw new Error("No prerendered blog post found: check the build output.");

const images = ["opengraph-image", "twitter-image"];
const files = ["/robots.txt", "/sitemap.xml", "/pt/blog/feed.xml"];
const paths = [...files, ...posts.flatMap((post) => images.map((image) => `${post}/${image}`))];

const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
  detached: true,
  stdio: ["ignore", "ignore", "inherit"],
});

async function ready() {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) break;
    try {
      // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request -- loopback preview server, no TLS needed
      await fetch(`${ORIGIN}/robots.txt`, { signal: AbortSignal.timeout(2_000) });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error("The preview server did not start.");
}

/** Headers of each rule in `_headers`: what the Worker (next.config.ts included) sent for that output. */
const rules = new Map();

try {
  await ready();
  for (const path of paths) {
    const response = await fetch(ORIGIN + path, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    const target = join(ASSETS, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(await response.arrayBuffer()));
    const rule = path.replace(/^\/pt\/blog\/[^/]+\/(opengraph-image|twitter-image)$/, "/pt/blog/:slug/$1");
    rules.set(rule, [
      "content-type", "cache-control", "x-robots-tag",
      "strict-transport-security", "x-frame-options", "x-content-type-options", "referrer-policy",
    ].flatMap((name) => {
      const value = response.headers.get(name);
      return value ? [`  ${name}: ${value}`] : [];
    }));
  }
} finally {
  // The whole group: workerd is a child of the preview server.
  process.kill(-server.pid);
}

appendFileSync(join(ASSETS, "_headers"), `\n${[...rules].map(([rule, headers]) => [rule, ...headers].join("\n")).join("\n")}\n`);
const configPath = join(WORKER, "worker.config.json");
const config = JSON.parse(readFileSync(configPath, "utf8"));
config.assets.runWorkerFirst.push(...[...rules.keys()].map((rule) => `!${rule.replace(":slug", "*")}`));
writeFileSync(configPath, JSON.stringify(config));

// vinext writes its own route types over the ones `next build` generates, which then breaks `yarn typecheck`.
// Both are generated and ignored by git; `next build` and `next dev` create them again.
rmSync(".next/types", { recursive: true, force: true });
rmSync("next-env.d.ts", { force: true });

console.log(`Saved ${paths.length} static route outputs.`);
