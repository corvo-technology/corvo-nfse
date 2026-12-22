import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { staticAssetsAdapter } from "@vinext/cloudflare/cache/static-assets-adapter";
import vinext from "vinext";
import { defineConfig } from "vite";
import { nfeProductionEnabled } from "./lib/nfe-availability";

// Second build path, for Cloudflare Workers. The Docker image keeps using `next build`.

// Read by next.config.ts, which vinext loads after this file.
process.env.CLOUDFLARE_BUILD = "1";

export default defineConfig({
  define: {
    __NFE_LIVE_AT_BUILD__: JSON.stringify(nfeProductionEnabled()),
    "process.env.CLOUDFLARE_BUILD": JSON.stringify("1"),
    // Public, read by the browser bundle at build time (same value as the var in cloudflare.config.ts).
    "process.env.NEXT_PUBLIC_API_URL": JSON.stringify(process.env.NEXT_PUBLIC_API_URL || "/api/proxy/v1"),
  },
  plugins: [
    vinext({
      cache: { cdn: { ...staticAssetsAdapter(), adapter: fileURLToPath(new URL("./cloudflare/static-cache.ts", import.meta.url)) } },
      prerender: { routes: "*" },
    }),
    cloudflare({ viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] } }),
  ],
});
