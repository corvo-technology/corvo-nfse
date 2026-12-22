import { bindings, defineConfig, defineWorker } from "cf/config";

// Public site on Cloudflare Workers. The Docker image (deploy/Dockerfile.web) does not use this file.
// No routes or custom domain on purpose: pointing the domain here is a manual, later step.
export default defineConfig({
  worker: defineWorker({
    name: "corvo-web",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-22",
    // process.env is filled from the vars and secrets below (default from 2025-04-01 with nodejs_compat).
    compatibilityFlags: ["nodejs_compat"],
    workersDev: true,
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      // proxy.ts must see every page request; hashed build files are served directly.
      // scripts/cloudflare-static-routes.mjs adds its outputs to this list after rendering them.
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      API_BASE_URL: bindings.text("https://api.corvo.tech"),
      APP_ORIGIN: bindings.text("https://www.corvo.tech"),
      NEXT_PUBLIC_API_URL: bindings.text("/api/proxy/v1"),
      TRUST_CF_CONNECTING_IP: bindings.text("true"),
      // Secret, set outside this file (see web/README.md): PROXY_SHARED_SECRET.
    },
  }),
});
