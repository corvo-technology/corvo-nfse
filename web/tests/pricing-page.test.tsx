// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import pt from "@/messages/pt.json";
import en from "@/messages/en.json";

type Messages = Record<string, unknown>;
const lookup = (messages: Messages, path: string): string => {
  const value = path.split(".").reduce<unknown>((node, key) => (node as Messages | undefined)?.[key], messages);
  if (typeof value !== "string") throw new Error(`missing message ${path}`);
  return value;
};

vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => {
    const messages = ((locale === "pt" ? pt : en) as Messages)[namespace] as Messages;
    return (key: string, values?: Record<string, string | number>) =>
      Object.entries(values ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), lookup(messages, key));
  },
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/site/header", () => ({ SiteHeader: () => <nav data-testid="nav" /> }));
vi.mock("@/components/site/footer", () => ({ SiteFooter: () => <footer data-testid="footer" /> }));

import PricingPage, { generateMetadata } from "@/app/[locale]/pricing/page";
import sitemap, { PAGES } from "@/app/sitemap";
import { PLANS } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { buildLlmsTxt } from "@/lib/llms";
import { SITE_COPY } from "@/lib/seo";

const params = (locale: string) => ({ params: Promise.resolve({ locale }) });

function jsonLd(html: string) {
  const raw = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1].replace(/&quot;/g, '"');
  return JSON.parse(raw) as { "@graph": Record<string, unknown>[] };
}

describe("pricing page", () => {
  it.each(["pt", "en"] as const)("renders every plan from the catalog in %s with a single h1", async (locale) => {
    const html = renderToStaticMarkup(await PricingPage(params(locale)));
    expect(html.match(/<h1/g)).toHaveLength(1);
    for (const plan of PLANS) {
      expect(html).toContain(brl(plan.monthlyCents));
      expect(html).toContain(brl(plan.annualMonthlyCents));
    }
    expect(html).toContain('href="/login?mode=signup"');
  });

  it.each(["pt", "en"] as const)("Offer prices in the JSON-LD match the catalog in %s", async (locale) => {
    const graph = jsonLd(renderToStaticMarkup(await PricingPage(params(locale))))["@graph"];
    const software = graph.find((node) => node["@type"] === "SoftwareApplication")!;
    const paid = software.offers.filter((offer: { price: string }) => offer.price !== "0");
    expect(paid.map((offer: { price: string }) => offer.price)).toEqual(PLANS.map((plan) => (plan.monthlyCents / 100).toFixed(2)));
    expect(paid.every((offer: { priceCurrency: string }) => offer.priceCurrency === "BRL")).toBe(true);
    const faq = graph.find((node) => node["@type"] === "FAQPage")!;
    expect(faq.mainEntity).toHaveLength(6);
    expect(graph.find((node) => node["@type"] === "BreadcrumbList")!.itemListElement).toHaveLength(2);
  });

  it("has canonical, hreflang and titles within search limits", async () => {
    for (const locale of ["pt", "en"] as const) {
      const meta = await generateMetadata(params(locale));
      expect(meta.alternates?.canonical).toBe(`https://www.corvo.tech/${locale}/pricing`);
      expect(meta.alternates?.languages).toMatchObject({ pt: "https://www.corvo.tech/pt/pricing", en: "https://www.corvo.tech/en/pricing" });
      expect(`${meta.title as string} | Corvo`.length).toBeLessThanOrEqual(60);
      expect((meta.description as string).length).toBeLessThanOrEqual(160);
      expect((meta.description as string).length).toBeGreaterThanOrEqual(120);
    }
  });

  it("is in the sitemap right after /start, in both languages", async () => {
    const paths = PAGES.map((page) => page.path);
    expect(paths.indexOf("/pricing")).toBe(paths.indexOf("/start") + 1);
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain("https://www.corvo.tech/pt/pricing");
    expect(urls).toContain("https://www.corvo.tech/en/pricing");
  });

  it("is listed in llms.txt with the plan prices", () => {
    expect(buildLlmsTxt("pt")).toContain(`https://www.corvo.tech/pt/pricing): planos Solo ${brl(PLANS[0].monthlyCents)}`);
    expect(buildLlmsTxt("en")).toContain("https://www.corvo.tech/en/pricing): plans Solo");
  });

  it("home title and description cover NFS-e, NF-e and NFC-e within limits", () => {
    for (const copy of Object.values(SITE_COPY)) {
      for (const type of ["NFS-e", "NF-e", "NFC-e"]) expect(`${copy.title} ${copy.description}`).toContain(type);
      expect(copy.title.length).toBeLessThanOrEqual(60);
      expect(copy.description.length).toBeLessThanOrEqual(160);
    }
  });
});
