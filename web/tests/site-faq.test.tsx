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
    return (key: string) => lookup(messages, key);
  },
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/site/header", () => ({ SiteHeader: () => <nav data-testid="nav" /> }));
vi.mock("@/components/site/footer", () => ({ SiteFooter: () => <footer data-testid="footer" /> }));

import FaqPage, { generateMetadata } from "@/app/[locale]/faq/page";
import sitemap from "@/app/sitemap";
import { proxy } from "@/proxy";
import { NextRequest } from "next/server";
import { buildLlmsFull, buildLlmsTxt } from "@/lib/llms";
import { FAQ_PATH, siteFaqItems, siteFaqJsonLd, siteFaqMarkdown, siteFaqSections } from "@/lib/site-faq";
import { AVULSO_UNIT_CENTS, PLANS } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { INTEGRATION_PLATFORMS } from "@/lib/integrations-catalog";

const LOCALES = ["pt", "en"] as const;
const params = (locale: string) => ({ params: Promise.resolve({ locale }) });
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

function jsonLd(html: string): Record<string, unknown>[] {
  const raw = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)?.[1] ?? "[]";
  const data = JSON.parse(raw);
  return Array.isArray(data) ? data : [data];
}

describe("site FAQ data", () => {
  it("has between 30 and 50 questions, the same in both languages and in the same order", () => {
    const ptIds = siteFaqItems("pt").map((item) => item.id);
    const enIds = siteFaqItems("en").map((item) => item.id);
    expect(ptIds.length).toBeGreaterThanOrEqual(30);
    expect(ptIds.length).toBeLessThanOrEqual(50);
    expect(enIds).toEqual(ptIds);
    expect(siteFaqSections("en").map((section) => section.id)).toEqual(siteFaqSections("pt").map((section) => section.id));
  });

  it("has unique anchor ids, for questions and sections together", () => {
    const ids = [...siteFaqSections("pt").map((section) => section.id), ...siteFaqItems("pt").map((item) => item.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it.each(LOCALES)("every question and answer is filled in, plain text and names Corvo in the first sentence (%s)", (locale) => {
    for (const item of siteFaqItems(locale)) {
      expect(item.question.trim().endsWith("?")).toBe(true);
      expect(item.answer.trim().length).toBeGreaterThan(80);
      expect(item.answer.split(/\.\s/)[0]).toContain("Corvo");
      expect(`${item.question} ${item.answer}`).not.toMatch(/<[a-z]|!/i);
    }
  });

  it("does not repeat the same text in both languages (the English is a real translation)", () => {
    const portuguese = siteFaqItems("pt");
    siteFaqItems("en").forEach((item, index) => {
      expect(item.question).not.toBe(portuguese[index].question);
      expect(item.answer).not.toBe(portuguese[index].answer);
    });
  });

  it.each(LOCALES)("takes prices, plans and integrations from their sources (%s)", (locale) => {
    const text = siteFaqItems(locale).map((item) => item.answer).join("\n");
    for (const plan of PLANS) expect(text).toContain(brl(plan.monthlyCents));
    expect(text).toContain(brl(AVULSO_UNIT_CENTS));
    for (const platform of INTEGRATION_PLATFORMS) expect(text).toContain(platform.name);
  });

  it("changes the NF-e/NFC-e production answer with the switch", () => {
    const answer = (live: boolean, locale: "pt" | "en") => siteFaqItems(locale, live).find((item) => item.id === "nfe-nfce-producao")!.answer;
    expect(answer(true, "pt")).toContain("já emitem em produção");
    expect(answer(false, "pt")).toContain("NFE_PRODUCTION_ENABLED=true");
    expect(answer(true, "en")).toContain("already issue in production");
    expect(answer(false, "en")).toContain("NFE_PRODUCTION_ENABLED=true");
  });

  it("links every answer that has a link to the same language, or to GitHub", () => {
    for (const locale of LOCALES) {
      for (const item of siteFaqItems(locale)) {
        if (item.link) expect(item.link.url.startsWith(`https://www.corvo.tech/${locale}/`) || item.link.url.startsWith("https://github.com/corvo-technology/")).toBe(true);
      }
    }
  });

  it("does not name or compare with private competitors", () => {
    const text = [...siteFaqItems("pt"), ...siteFaqItems("en")].map((item) => `${item.question} ${item.answer}`).join("\n");
    expect(text).not.toMatch(/Focus NFe|eNotas|NFe\.io|Bling|Tiny|PlugNotas|Omie|Conta Azul/i);
  });
});

describe("/faq page", () => {
  it.each(LOCALES)("renders one h1, every section, question and answer as visible text, with its anchor id (%s)", async (locale) => {
    const html = renderToStaticMarkup(await FaqPage(params(locale)));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain(escape((locale === "pt" ? pt : en).SiteFaqPage.hero.title));
    expect(html).toContain(`href="/${locale}/start"`);
    for (const section of siteFaqSections(locale)) {
      expect(html).toContain(`id="${section.id}"`);
      expect(html).toContain(`href="#${section.id}"`);
      expect(html).toContain(escape(section.title));
    }
    for (const item of siteFaqItems(locale)) {
      expect(html).toContain(`id="${item.id}"`);
      expect(html).toContain(escape(item.question));
      expect(html).toContain(escape(item.answer));
    }
    expect(html).not.toContain("<details");
  });

  it.each(LOCALES)("embeds a FAQPage with every question and answer, and a BreadcrumbList (%s)", async (locale) => {
    const data = jsonLd(renderToStaticMarkup(await FaqPage(params(locale))));
    expect(data.map((item) => item["@type"])).toEqual(["BreadcrumbList", "FAQPage"]);
    const faq = data[1] as { "@id": string; inLanguage: string; mainEntity: { "@type": string; name: string; acceptedAnswer: { "@type": string; text: string; url: string } }[] };
    expect(faq["@id"]).toBe(`https://www.corvo.tech/${locale}/faq#faq`);
    expect(faq.inLanguage).toBe(locale === "pt" ? "pt-BR" : "en");
    const items = siteFaqItems(locale);
    expect(faq.mainEntity).toHaveLength(items.length);
    items.forEach((item, index) => {
      expect(faq.mainEntity[index]).toMatchObject({
        "@type": "Question",
        name: item.question,
        acceptedAnswer: { "@type": "Answer", text: item.answer, url: `https://www.corvo.tech/${locale}/faq#${item.id}` },
      });
    });
    const crumbs = data[0] as { itemListElement: { item: string }[] };
    expect(crumbs.itemListElement.map((crumb) => crumb.item)).toEqual([`https://www.corvo.tech/${locale}`, `https://www.corvo.tech/${locale}/faq`]);
    expect(siteFaqJsonLd(locale, true)).toMatchObject({ "@type": "FAQPage" });
  });

  it.each(LOCALES)("has canonical, hreflang, the search title and a description inside the limits (%s)", async (locale) => {
    const metadata = await generateMetadata(params(locale));
    expect(metadata.alternates?.canonical).toBe(`https://www.corvo.tech/${locale}/faq`);
    expect(metadata.alternates?.languages).toMatchObject({
      pt: "https://www.corvo.tech/pt/faq",
      en: "https://www.corvo.tech/en/faq",
      "x-default": "https://www.corvo.tech/pt/faq",
    });
    const title = metadata.title as { absolute: string };
    expect(title.absolute).toBe(locale === "pt" ? "Perguntas frequentes sobre a Corvo — API de nota fiscal (NFS-e, NF-e, NFC-e)" : "Frequently asked questions about Corvo — invoice API (NFS-e, NF-e, NFC-e)");
    expect(String(metadata.description).length).toBeGreaterThanOrEqual(120);
    expect(String(metadata.description).length).toBeLessThanOrEqual(160);
  });

  it("has the same footer link text in both languages, and no exclamation marks in the page messages", () => {
    expect(pt.Footer.faq).toBe("Perguntas frequentes");
    expect(en.Footer.faq).toBe("FAQ");
    expect(JSON.stringify(pt.SiteFaqPage) + JSON.stringify(en.SiteFaqPage)).not.toContain("!");
  });
});

describe("sitemap, proxy and llms.txt", () => {
  it("lists /pt/faq and /en/faq with hreflang alternates", async () => {
    const entries = await sitemap();
    for (const locale of LOCALES) {
      const entry = entries.find((item) => item.url === `https://www.corvo.tech/${locale}${FAQ_PATH}`);
      expect(entry).toBeDefined();
      expect(entry?.alternates?.languages).toMatchObject({ pt: "https://www.corvo.tech/pt/faq", en: "https://www.corvo.tech/en/faq", "x-default": "https://www.corvo.tech/pt/faq" });
    }
  });

  it("serves /pt/faq and /en/faq to anonymous visitors", () => {
    for (const locale of LOCALES) {
      const response = proxy(new NextRequest(`https://www.corvo.tech/${locale}/faq`));
      expect(response.status).toBeLessThan(300);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-middleware-rewrite") ?? "").not.toContain("__not-found");
    }
  });

  it.each(LOCALES)("puts the whole FAQ in llms.txt and llms-full.txt, with the page link (%s)", (locale) => {
    const markdown = siteFaqMarkdown(locale);
    for (const item of siteFaqItems(locale)) {
      expect(markdown).toContain(`#### ${item.question}`);
      expect(markdown).toContain(item.answer);
    }
    for (const text of [buildLlmsTxt(locale), buildLlmsFull(locale)]) {
      expect(text).toContain(markdown);
      expect(text).toContain(`https://www.corvo.tech/${locale}/faq`);
    }
  });
});
