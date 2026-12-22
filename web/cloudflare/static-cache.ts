import createStaticAssetsCacheAdapter from "@vinext/cloudflare/cache/static-assets-adapter.runtime";
import { nfeProductionEnabled } from "../lib/nfe-availability";

declare const __NFE_LIVE_AT_BUILD__: boolean;

/** Pages that list data from the API: a build made while the API is down must not freeze "unavailable". */
const ALWAYS_RENDER = /:\/(en|pt)\/roadmap:/;

/**
 * The read-only cache of pages prerendered at build (vinext), with two changes:
 * - an old entry never counts as stale: nothing can be written back, so rendering it again in the
 *   background would only spend CPU on every request;
 * - what the build cannot know is rendered in the Worker: the public roadmap, and the pages with a
 *   one minute revalidate when NFE_PRODUCTION_ENABLED differs from the value used at build.
 */
export default function createStaticCache(context: Parameters<typeof createStaticAssetsCacheAdapter>[0]) {
  const cache = createStaticAssetsCacheAdapter(context);
  const get = cache.get.bind(cache);
  cache.get = async (key: string) => {
    if (ALWAYS_RENDER.test(key)) return null;
    const entry = await get(key);
    if (!entry) return null;
    if (entry.cacheControl?.revalidate === 60 && nfeProductionEnabled() !== __NFE_LIVE_AT_BUILD__) return null;
    return { ...entry, lastModified: Date.now() };
  };
  return cache;
}
