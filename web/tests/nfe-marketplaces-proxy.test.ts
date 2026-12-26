import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "@/app/api/proxy/[...path]/route";
import { nfeMarketplaces, setCsrfToken } from "@/lib/api";

const calls: Array<{ method: string; path: string }> = [];
const handlers = { GET, POST, DELETE } as const;

beforeEach(() => {
  calls.length = 0;
  setCsrfToken("csrf");
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ method: String(init?.method ?? "GET"), path: String(input) });
    return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("web client and proxy agree on the NF-e marketplaces routes", () => {
  it("every nfeMarketplaces.* call is let through by the proxy", async () => {
    await Promise.allSettled([
      nfeMarketplaces.list("company-1"),
      nfeMarketplaces.save("company-1", { name: "TikTok Shop", cnpj: "11222333000181", storeId: "minha-loja" }),
      nfeMarketplaces.remove("company-1", "m1"),
    ]);
    expect(calls.map((c) => `${c.method} ${c.path.replace("/api/proxy/v1/", "")}`)).toEqual([
      "GET companies/company-1/nfe-marketplaces", "POST companies/company-1/nfe-marketplaces", "DELETE companies/company-1/nfe-marketplaces/m1",
    ]);
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 200 }))));
    vi.stubEnv("APP_ORIGIN", "http://localhost:4000"); vi.stubEnv("API_BASE_URL", "http://localhost:3000");
    for (const call of calls) {
      const route = call.path.replace("/api/proxy/", "").split("?")[0]!;
      const request = new NextRequest(`http://localhost:4000/api/proxy/${route}`, { method: call.method, headers: { origin: "http://localhost:4000" } });
      const response = await handlers[call.method as keyof typeof handlers](request, { params: Promise.resolve({ path: route.split("/") }) });
      expect(response.status, `${call.method} ${route}`).not.toBe(404);
    }
  });
});
