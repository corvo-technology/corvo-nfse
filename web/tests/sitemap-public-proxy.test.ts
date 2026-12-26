import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { PAGES, blogPages } from "@/app/sitemap";

const run = (path: string) => proxy(new NextRequest(`https://www.corvo.tech${path}`));
const rewriteTarget = (response: Response) => {
  const value = response.headers.get("x-middleware-rewrite");
  return value ? new URL(value).pathname : null;
};

// Regression: /pricing, /ai and /accountants were in the sitemap but missing from the proxy's
// public paths, so production answered 404. Every sitemap page must be served by the proxy.
const cases = [
  ...PAGES.flatMap(({ path }) => (["pt", "en"] as const).map((locale) => `/${locale}${path}`)),
  ...blogPages().map(({ path }) => `/pt${path}`),
];

describe("every sitemap page is served by the proxy", () => {
  it("covers the pages that broke in production", () => {
    for (const path of ["/pt/pricing", "/en/pricing", "/pt/ai", "/en/ai", "/pt/accountants", "/en/accountants"]) {
      expect(cases).toContain(path);
    }
    expect(cases.some((path) => path.includes("/integrations/"))).toBe(true);
  });

  for (const path of cases) {
    it(`${path} is public`, () => {
      const response = run(path);
      expect(response.status).toBeLessThan(300);
      expect(response.headers.get("location")).toBeNull();
      expect(rewriteTarget(response) ?? "").not.toContain("__not-found");
    });
  }
});
