// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ config: vi.fn() }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    setRequestLocale: () => {},
    getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
      createTranslator({ locale, messages: (locale === "pt" ? (await import("@/messages/pt.json")).default : (await import("@/messages/en.json")).default) as never, namespace: namespace as never }),
  };
});
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/site/header", () => ({ SiteHeader: () => <nav /> }));
vi.mock("@/lib/deployment-config", async (original) => ({ ...(await original<typeof import("@/lib/deployment-config")>()), fetchDeploymentConfig: mocks.config }));
vi.mock("@/lib/roadmap-public", async (original) => ({ ...(await original<typeof import("@/lib/roadmap-public")>()), fetchPublicRoadmap: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/referral-rules", () => ({ fetchReferralRules: vi.fn().mockResolvedValue(null) }));

import Page, { generateMetadata } from "@/app/[locale]/implementation/page";
import OpenSourcePage from "@/app/[locale]/open-source/page";
import sitemap from "@/app/sitemap";
import { CloudProvider } from "@/components/site/cloud-only";
import { SiteFooter } from "@/components/site/footer";
import { buildLlmsTxt, loadImplementationForLlms } from "@/lib/llms";
import nextConfig from "@/next.config";
import { proxy } from "@/proxy";

const CLOUD = { deploymentMode: "cloud", billingEnabled: true, signupMode: "open", turnstileSiteKey: null, turnstileLogin: false };
const SELF = { deploymentMode: "self_hosted", billingEnabled: false, signupMode: "closed", turnstileSiteKey: null, turnstileLogin: false };
const LOCALES = ["pt", "en"] as const;
const MESSAGES = { pt, en };
const params = (locale: string) => ({ params: Promise.resolve({ locale }) });
const wrap = (locale: "pt" | "en", cloud: boolean, node: React.ReactNode) => (
  <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}><CloudProvider cloud={cloud}>{node}</CloudProvider></NextIntlClientProvider>
);
const html = async (locale: "pt" | "en") => renderToStaticMarkup(wrap(locale, true, await Page(params(locale))));

beforeEach(() => mocks.config.mockResolvedValue(CLOUD));
afterEach(() => { cleanup(); mocks.config.mockReset(); });

describe("/implementation page", () => {
  it.each(LOCALES)("shows the offer, the form with nothing checked and no price (%s)", async (locale) => {
    const out = await html(locale);
    const page = new DOMParser().parseFromString(out, "text/html");
    const copy = MESSAGES[locale].SiteImplementation;
    expect(page.querySelectorAll("h1")).toHaveLength(1);
    expect(page.querySelector("h1")?.textContent).toBe(copy.hero.title);
    expect(page.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
    expect(page.querySelectorAll('input[type="radio"]')).toHaveLength(6);
    expect(page.querySelectorAll("input:checked")).toHaveLength(0);
    // Updates are not part of the offer, and the page says so.
    expect(page.body.textContent).toContain(copy.faq.items.updates.a.split(".")[0]);
    expect(page.querySelectorAll("details")).toHaveLength(4);
    expect(out).not.toContain("R$");
    expect(out).toContain(`href="/${locale}/privacy"`);
    expect(out).toContain('"@type":"FAQPage"');
    expect(out).toContain('"@type":"BreadcrumbList"');
  });

  it("is a 404 on a self-hosted install", async () => {
    mocks.config.mockResolvedValue(SELF);
    await expect(Page(params("pt"))).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it.each(LOCALES)("has canonical and hreflang (%s)", async (locale) => {
    const metadata = await generateMetadata(params(locale));
    expect(metadata.alternates?.canonical).toBe(`https://www.corvo.tech/${locale}/implementation`);
    expect(metadata.alternates?.languages).toMatchObject({ pt: "https://www.corvo.tech/pt/implementation", en: "https://www.corvo.tech/en/implementation" });
  });

  it("is a public path, rendered per request and never kept by the CDN", async () => {
    for (const locale of LOCALES) {
      const response = proxy(new NextRequest(`https://www.corvo.tech/${locale}/implementation`));
      expect(response.status).toBeLessThan(300);
      expect(response.headers.get("x-middleware-rewrite") ?? "").not.toContain("__not-found");
    }
    expect(await import("@/app/[locale]/implementation/page")).toMatchObject({ dynamic: "force-dynamic" });
    const headers = await nextConfig.headers!();
    const own = headers.findIndex((rule) => rule.source === "/:locale(en|pt)/implementation");
    expect(headers[own]?.headers).toEqual([{ key: "Cache-Control", value: expect.stringContaining("no-store") }]);
    expect(own).toBeGreaterThan(headers.findIndex((rule) => rule.source === "/:locale(en|pt)/:path*"));
  });
});

describe("links to the page", () => {
  it.each(LOCALES)("the footer and /open-source link it in the cloud only (%s)", async (locale) => {
    const label = locale === "pt" ? "Implantação em empresas" : "On-premises setup";
    render(wrap(locale, true, <SiteFooter />));
    expect(screen.getByRole("link", { name: label }).getAttribute("href")).toBe(`/${locale}/implementation`);
    cleanup();
    render(wrap(locale, false, <SiteFooter />));
    expect(screen.queryByRole("link", { name: label })).toBeNull();

    const openSource = await OpenSourcePage(params(locale));
    expect(renderToStaticMarkup(wrap(locale, true, openSource))).toContain(`href="/${locale}/implementation"`);
    expect(renderToStaticMarkup(wrap(locale, false, openSource))).not.toContain("/implementation");
  });

  it("sitemap and llms.txt list it in the cloud only", async () => {
    expect((await sitemap()).map((entry) => entry.url)).toEqual(expect.arrayContaining(["https://www.corvo.tech/pt/implementation", "https://www.corvo.tech/en/implementation"]));
    expect(buildLlmsTxt("pt", null, false, await loadImplementationForLlms())).toContain("https://www.corvo.tech/pt/implementation");
    mocks.config.mockResolvedValue(SELF);
    expect((await sitemap()).some((entry) => entry.url.includes("/implementation"))).toBe(false);
    expect(buildLlmsTxt("en", null, false, await loadImplementationForLlms())).not.toContain("/implementation");
  });
});
