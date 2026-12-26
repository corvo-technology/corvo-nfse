import { describe, expect, it } from "vitest";
import * as termsPage from "@/app/[locale]/referral-terms/page";
import * as programPage from "@/app/[locale]/referrals/page";
import * as sitemap from "@/app/sitemap";
import nextConfig from "@/next.config";

describe("referral pages are never frozen by a build or a cache", () => {
  it.each([["the program page", programPage], ["the terms page", termsPage], ["the sitemap", sitemap]])("renders %s on each request", (_name, route) => {
    expect(route).toMatchObject({ dynamic: "force-dynamic" });
    expect(route).not.toHaveProperty("revalidate");
  });

  it("forbids caching the two pages, after the public cache rule so that it wins", async () => {
    const headers = await nextConfig.headers!();
    const own = headers.findIndex((rule) => rule.source === "/:locale(en|pt)/:page(referrals|referral-terms)");
    expect(headers[own]?.headers).toEqual([{ key: "Cache-Control", value: expect.stringContaining("no-store") }]);
    expect(own).toBeGreaterThan(headers.findIndex((rule) => rule.source === "/:locale(en|pt)/:path*"));
  });
});
