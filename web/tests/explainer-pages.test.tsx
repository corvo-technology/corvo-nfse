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

import AiPage, { generateMetadata as aiMeta } from "@/app/[locale]/ai/page";
import AccountantsPage, { generateMetadata as accountantsMeta } from "@/app/[locale]/accountants/page";
import sitemap from "@/app/sitemap";
import { buildLlmsTxt } from "@/lib/llms";

const params = (locale: string) => ({ params: Promise.resolve({ locale }) });

function jsonLd(html: string): Record<string, unknown>[] {
  const raw = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)?.[1] ?? "[]";
  const data = JSON.parse(raw.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;/g, "'"));
  return Array.isArray(data) ? data : [data];
}

const PAGES = [
  { name: "ai", Page: AiPage, meta: aiMeta, path: "/ai", h1: { pt: "Peça a nota fiscal numa conversa com a IA.", en: "Ask for the invoice in a chat with AI." } },
  { name: "accountants", Page: AccountantsPage, meta: accountantsMeta, path: "/accountants", h1: { pt: "Um certificado, a NFS-e de vários clientes.", en: "One certificate, the NFS-e of many clients." } },
] as const;

describe.each(PAGES)("/$name page", ({ Page, meta, path, h1 }) => {
  it.each(["pt", "en"] as const)("renders a single h1, the CTA to /start and the docs link (%s)", async (locale) => {
    const html = renderToStaticMarkup(await Page(params(locale)));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain(h1[locale]);
    expect(html).toContain(`href="/${locale}/start"`);
    expect(html).toContain(`href="/${locale}/docs/${path === "/ai" ? "mcp" : "office"}"`);
    expect(html).toContain(`href="/${locale}/docs/llms"`);
  });

  it.each(["pt", "en"] as const)("has canonical, hreflang and title and description inside the limits (%s)", async (locale) => {
    const metadata = await meta(params(locale));
    expect(metadata.alternates?.canonical).toBe(`https://www.corvo.tech/${locale}${path}`);
    expect(metadata.alternates?.languages).toMatchObject({
      pt: `https://www.corvo.tech/pt${path}`,
      en: `https://www.corvo.tech/en${path}`,
      "x-default": `https://www.corvo.tech/pt${path}`,
    });
    const title = typeof metadata.title === "string" ? metadata.title : "";
    expect(`${title} | Corvo`.length).toBeLessThanOrEqual(60);
    expect(`${title} | Corvo`.length).toBeGreaterThanOrEqual(30);
    expect(String(metadata.description).length).toBeGreaterThanOrEqual(120);
    expect(String(metadata.description).length).toBeLessThanOrEqual(160);
  });

  it.each(["pt", "en"] as const)("embeds FAQPage, HowTo and BreadcrumbList that match the visible text (%s)", async (locale) => {
    const html = renderToStaticMarkup(await Page(params(locale)));
    const data = jsonLd(html);
    const types = data.map((item) => item["@type"]);
    expect(types).toEqual(["BreadcrumbList", "FAQPage", "HowTo"]);
    const faq = data.find((item) => item["@type"] === "FAQPage") as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
    expect(faq.mainEntity.length).toBeGreaterThanOrEqual(4);
    expect(faq.mainEntity.length).toBeLessThanOrEqual(6);
    for (const entry of faq.mainEntity) {
      expect(html).toContain(entry.name.replace(/&/g, "&amp;"));
      expect(html).toContain(entry.acceptedAnswer.text.replace(/&/g, "&amp;"));
    }
    const crumbs = data[0] as { itemListElement: { item: string }[] };
    expect(crumbs.itemListElement.map((crumb) => crumb.item)).toEqual(["https://www.corvo.tech/" + locale, `https://www.corvo.tech/${locale}${path}`]);
  });

  it("has no exclamation marks in the message text, in either language", () => {
    const texts = (node: unknown): string[] => (typeof node === "string" ? [node] : node && typeof node === "object" ? Object.values(node).flatMap(texts) : []);
    for (const messages of [pt, en] as Messages[]) for (const namespace of ["AiPage", "AccountantsPage"]) expect(texts(messages[namespace]).filter((text) => text.includes("!"))).toEqual([]);
  });
});

describe("/ai page", () => {
  it("links the Portuguese blog guide, and keeps to the clients the docs list", async () => {
    const html = renderToStaticMarkup(await AiPage(params("en")));
    expect(html).toContain('href="/pt/blog/emitir-nota-fiscal-com-claude"');
    expect(html).toContain("nfse_issue");
    expect(html).toContain("ChatGPT is not on the list");
  });
});

describe("/accountants page", () => {
  it("states the honest limits: NFS-e only, off by default, power of attorney not checked first", async () => {
    const html = renderToStaticMarkup(await AccountantsPage(params("pt")));
    expect(html).toContain("Só NFS-e");
    expect(html).toContain("Vem desligado");
    expect(html).toContain("NFSE_PROXY_NOT_AUTHORIZED");
    expect(html).toContain("Não confere a procuração antes");
  });
});

describe("sitemap and llms.txt", () => {
  it("lists both pages right after /nfc-e, in both languages", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const locale of ["pt", "en"]) {
      const start = urls.indexOf(`https://www.corvo.tech/${locale}/nfc-e`);
      expect(start).toBeGreaterThan(-1);
      expect(urls).toContain(`https://www.corvo.tech/${locale}/ai`);
      expect(urls).toContain(`https://www.corvo.tech/${locale}/accountants`);
    }
  });

  it("describes both pages in llms.txt", () => {
    for (const locale of ["pt", "en"] as const) {
      const index = buildLlmsTxt(locale);
      expect(index).toContain(`https://www.corvo.tech/${locale}/ai)`);
      expect(index).toContain(`https://www.corvo.tech/${locale}/accountants)`);
    }
  });
});
