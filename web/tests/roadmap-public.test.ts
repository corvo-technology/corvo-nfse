import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchPublicRoadmap, resetPublicRoadmapCache } from "@/lib/roadmap-public";

const wire = (items: unknown[]) => new Response(JSON.stringify({ data: { items } }), { status: 200 });
const good = { id: "i1", status: "planned", titlePt: "Titulo", descriptionPt: "Descricao", titleEn: null, descriptionEn: null, likes: 2, launchedAt: null };

describe("fetchPublicRoadmap", () => {
  beforeEach(() => { vi.stubEnv("API_BASE_URL", "http://api.test"); resetPublicRoadmapCache(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("reads GET /v1/public/roadmap, cached for 60 seconds, with a 3 second timeout", async () => {
    const fetchMock = vi.fn().mockResolvedValue(wire([good]));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchPublicRoadmap()).resolves.toEqual([good]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("http://api.test/v1/public/roadmap");
    expect(init.next).toEqual({ revalidate: 60 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("never throws: an error, a bad status or a bad body become null when nothing was loaded before", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(fetchPublicRoadmap()).resolves.toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x", { status: 500 })));
    await expect(fetchPublicRoadmap()).resolves.toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ hello: 1 }), { status: 200 })));
    await expect(fetchPublicRoadmap()).resolves.toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(wire([{ id: 1 }])));
    await expect(fetchPublicRoadmap()).resolves.toBeNull();
  });

  it("with the API down, keeps showing the last list that loaded", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(wire([good])));
    await fetchPublicRoadmap();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(fetchPublicRoadmap()).resolves.toEqual([good]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x", { status: 503 })));
    await expect(fetchPublicRoadmap()).resolves.toEqual([good]);
  });

  it("without an API address in production it answers null (or the last list)", async () => {
    vi.stubEnv("API_BASE_URL", "");
    vi.stubEnv("NODE_ENV", "production");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchPublicRoadmap()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
