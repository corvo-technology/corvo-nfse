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
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/site/header", () => ({ SiteHeader: () => <nav /> }));
vi.mock("@/components/site/footer", () => ({ SiteFooter: () => <footer /> }));

import IntegrationPage, { generateMetadata, generateStaticParams } from "@/app/[locale]/integrations/[id]/page";
import sitemap from "@/app/sitemap";
import { POST_SLUGS } from "@/lib/blog/registry";
import { buildLlmsTxt } from "@/lib/llms";

const LIVE = ["stripe", "woovi", "abacatepay", "pushinpay", "hotmart", "kiwify", "eduzz", "monetizze", "pagarme", "mercadopago", "asaas"];
const SOON: string[] = [];
const params = (locale: string, id: string) => ({ params: Promise.resolve({ locale, id }) });

const jsonLd = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((match) => JSON.parse(match[1].replace(/\\u003c/g, "<")) as Record<string, unknown>);

describe("integration landing pages", () => {
  it("builds static params for the eleven live ids in both languages, none for the others", () => {
    const list = generateStaticParams();
    expect(list).toHaveLength(22);
    for (const id of SOON) expect(list.some((entry) => entry.id === id)).toBe(false);
    for (const id of LIVE) for (const locale of ["pt", "en"]) expect(list).toContainEqual({ locale, id });
  });

  it.each(SOON.concat("nope"))("answers 404 for %s", async (id) => {
    await expect(IntegrationPage(params("pt", id))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(generateMetadata(params("pt", id))).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("renders the Kiwify page in Portuguese: one h1, steps, FAQ and links", async () => {
    const html = renderToStaticMarkup(await IntegrationPage(params("pt", "kiwify")));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("Nota fiscal automática na Kiwify");
    expect(html).toContain("Preciso de certificado digital");
    expect(html).toContain("Funciona para MEI?");
    expect(html).toContain('href="/pt/start"');
    expect(html).toContain('href="/pt/docs/payment-integrations"');
    expect(html).toContain('href="/pt/integrations"');
  });

  it.each([
    ["pt", "Nota fiscal automática na Monetizze", "Venda bloqueada (em disputa): nada muda"],
    ["en", "Automatic NFS-e invoice for Monetizze sales", "Blocked (disputed) sale: nothing changes"],
  ])("renders the Monetizze page in %s with what happens to a disputed sale", async (locale, title, disputed) => {
    const html = renderToStaticMarkup(await IntegrationPage(params(locale, "monetizze")));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain(title);
    expect(html).toContain(disputed);
    expect(html).toContain("Chave única");
    expect(html).toContain(`href="/${locale}/docs/payment-integrations"`);
  });

  it("has FAQPage and BreadcrumbList JSON-LD whose answers are the visible ones", async () => {
    const html = renderToStaticMarkup(await IntegrationPage(params("pt", "stripe")));
    const blocks = jsonLd(html);
    const faq = blocks.find((block) => block["@type"] === "FAQPage") as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
    const crumbs = blocks.find((block) => block["@type"] === "BreadcrumbList") as { itemListElement: { name: string; item: string }[] };
    expect(faq.mainEntity).toHaveLength(6);
    for (const entry of faq.mainEntity) {
      expect(html).toContain(entry.name);
      expect(html).toContain(entry.acceptedAnswer.text.replace(/&/g, "&amp;"));
    }
    expect(crumbs.itemListElement.map((item) => item.item)).toEqual([
      "https://www.corvo.tech/pt",
      "https://www.corvo.tech/pt/integrations",
      "https://www.corvo.tech/pt/integrations/stripe",
    ]);
  });

  it.each(LIVE)("%s: unique title and description within the limits, canonical and hreflang, in both languages", async (id) => {
    for (const locale of ["pt", "en"]) {
      const meta = await generateMetadata(params(locale, id));
      const title = String(meta.title);
      expect(`${title} | Corvo`.length).toBeLessThanOrEqual(60);
      expect(String(meta.description).length).toBeGreaterThanOrEqual(120);
      expect(String(meta.description).length).toBeLessThanOrEqual(160);
      expect(meta.alternates?.canonical).toBe(`https://www.corvo.tech/${locale}/integrations/${id}`);
      expect(meta.alternates?.languages).toMatchObject({ pt: `https://www.corvo.tech/pt/integrations/${id}`, en: `https://www.corvo.tech/en/integrations/${id}` });
    }
    const titles = new Set(await Promise.all(LIVE.map(async (other) => String((await generateMetadata(params("pt", other))).title))));
    expect(titles.size).toBe(LIVE.length);
  });

  it("renders in English", async () => {
    const html = renderToStaticMarkup(await IntegrationPage(params("en", "hotmart")));
    expect(html).toContain("Automatic NFS-e invoice for Hotmart sales");
    expect(html).toContain('href="/en/start"');
  });

  it.each([
    ["pt", "uma por parcela paga"],
    ["en", "one per paid installment"],
  ])("the Asaas page says an installment sale gets one invoice per installment, in %s", async (locale, text) => {
    const html = renderToStaticMarkup(await IntegrationPage(params(locale, "asaas")));
    expect(html).toContain(text);
    expect(html).toContain("asaas-access-token");
  });

  it("renders in English", async () => {
    const html = renderToStaticMarkup(await IntegrationPage(params("en", "hotmart")));
    expect(html).toContain("Automatic NFS-e invoice for Hotmart sales");
    expect(html).toContain('href="/en/start"');
  });

  it.each(LIVE)("%s: links the related blog article in Portuguese only", async (id) => {
    const info = ["hotmart", "kiwify", "eduzz", "monetizze"].includes(id);
    const slug = info ? "nota-fiscal-infoprodutor-hotmart-kiwify-eduzz-monetizze" : "nota-fiscal-automatica-para-cada-venda-integracoes";
    const portuguese = renderToStaticMarkup(await IntegrationPage(params("pt", id)));
    expect([...portuguese.matchAll(/href="([^"]*\/blog\/[^"]*)"/g)].map((match) => match[1])).toEqual([`/pt/blog/${slug}`]);
    expect(POST_SLUGS).toContain(slug);
    expect(renderToStaticMarkup(await IntegrationPage(params("en", id)))).not.toContain("/blog");
  });

  it("the sitemap lists the eleven pages in both languages, and none of the soon ones", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const id of LIVE) for (const locale of ["pt", "en"]) expect(urls).toContain(`https://www.corvo.tech/${locale}/integrations/${id}`);
    for (const id of SOON) expect(urls.some((url) => url.endsWith(`/integrations/${id}`))).toBe(false);
  });

  it("llms.txt links the eleven pages", () => {
    for (const locale of ["pt", "en"] as const) {
      const text = buildLlmsTxt(locale);
      for (const id of LIVE) expect(text).toContain(`https://www.corvo.tech/${locale}/integrations/${id}`);
    }
  });
});
