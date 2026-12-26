// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

type Messages = Record<string, unknown>;
const lookup = (messages: Messages, path: string): string => {
  const value = path.split(".").reduce<unknown>((node, key) => (node as Messages | undefined)?.[key], messages);
  if (typeof value !== "string") throw new Error(`missing message ${path}`);
  return value;
};

const rules = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));

vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => {
    const messages = ((locale === "pt" ? pt : en) as Messages)[namespace] as Messages;
    return (key: string) => lookup(messages, key);
  },
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/pt", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/referral-rules", () => ({ fetchReferralRules: async () => rules.current }));

import AccountantsPage, { generateMetadata as accountantsMeta } from "@/app/[locale]/accountants/page";
import AiPage, { generateMetadata as aiMeta } from "@/app/[locale]/ai/page";
import sitemap from "@/app/sitemap";
import { buildLlmsTxt } from "@/lib/llms";
import { MCP_SERVER_URL } from "@/lib/mcp-config";

type Page = typeof AiPage;
type Locale = "pt" | "en";

const open = async (Page: Page, locale: Locale) =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : pt}>
      {await Page({ params: Promise.resolve({ locale }) })}
    </NextIntlClientProvider>,
  );
const hrefs = (scope: HTMLElement) => [...scope.querySelectorAll("a")].map((a) => a.getAttribute("href"));
const jsonLd = (container: HTMLElement) => JSON.parse(container.querySelector('script[type="application/ld+json"]')!.innerHTML) as Record<string, unknown>[];

afterEach(() => {
  cleanup();
  rules.current = null;
});

const PAGES = [
  { name: "ai", Page: AiPage, meta: aiMeta, path: "/ai", ns: "SiteAi", sections: ["prompts", "control", "connect", "more", "faq", "closing"], h1: { pt: "Peça a nota em português.", en: "Just ask for the invoice." } },
  { name: "accountants", Page: AccountantsPage, meta: accountantsMeta, path: "/accountants", ns: "SiteAccountants", sections: ["steps", "client", "more", "faq", "closing"], h1: { pt: "Um certificado. A NFS-e de vários clientes.", en: "One certificate. NFS-e for all your clients." } },
] as const;

describe.each(PAGES)("/$name page", ({ Page, meta, path, ns, sections, h1 }) => {
  it.each(["pt", "en"] as const)("has one h1 and the sections in order (%s)", async (locale) => {
    const { container } = await open(Page, locale);
    const messages = (locale === "pt" ? pt : en)[ns] as unknown as Record<string, { title: string }>;
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("h1")!.textContent).toBe(h1[locale]);
    expect([...container.querySelectorAll("main h2")].map((h2) => h2.textContent)).toEqual(sections.map((key) => messages[key].title));
    expect(container.querySelector("#perguntas")).toBeTruthy();
    for (const link of container.querySelectorAll('main a[href^="#"]')) expect(container.querySelector(link.getAttribute("href")!)).toBeTruthy();
  });

  it.each(["pt", "en"] as const)("has canonical, hreflang and title and description inside the limits (%s)", async (locale) => {
    const metadata = await meta({ params: Promise.resolve({ locale }) });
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

  it.each(["pt", "en"] as const)("builds FAQPage, HowTo and BreadcrumbList from the visible text (%s)", async (locale) => {
    const { container } = await open(Page, locale);
    const data = jsonLd(container);
    expect(data.map((item) => item["@type"])).toEqual(["BreadcrumbList", "FAQPage", "HowTo"]);
    const faq = data[1].mainEntity as { name: string; acceptedAnswer: { text: string } }[];
    const visible = [...container.querySelectorAll("#perguntas h3")].map((h3) => h3.textContent);
    expect(faq.map((entry) => entry.name)).toEqual(visible);
    for (const entry of faq) expect(container.querySelector("#perguntas")!.textContent).toContain(entry.acceptedAnswer.text);
    for (const step of data[2].step as { text: string }[]) expect(container.textContent).toContain(step.text);
    const crumbs = data[0].itemListElement as { item: string }[];
    expect(crumbs.map((crumb) => crumb.item)).toEqual([`https://www.corvo.tech/${locale}`, `https://www.corvo.tech/${locale}${path}`]);
  });
});

describe("/ai page", () => {
  it("keeps the internal links of the page it replaces", async () => {
    const { container } = await open(AiPage, "en");
    expect(hrefs(container.querySelector("main")!)).toEqual(expect.arrayContaining(["/en/docs/mcp", "/en/docs/llms", "/pt/blog/emitir-nota-fiscal-com-claude", "/en/accountants", "#conectar", "#pedir"]));
    expect(container.textContent).toContain("ChatGPT is not on the list");
  });

  it("switches the kind of request with the keyboard", async () => {
    await open(AiPage, "pt");
    const list = screen.getByRole("tablist", { name: "Tipos de pedido" });
    const tab = (name: string) => within(list).getByRole("tab", { name });
    fireEvent.keyDown(tab("Emitir"), { key: "ArrowRight" });
    expect(tab("Consultar").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("Consultar"));
  });

  it("takes the address from the MCP configuration and copies it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { container } = await open(AiPage, "pt");
    expect([...container.querySelectorAll("code")].map((code) => code.textContent)).toEqual([MCP_SERVER_URL, `claude mcp add --transport http corvo ${MCP_SERVER_URL}`, MCP_SERVER_URL]);
    fireEvent.click(screen.getByRole("button", { name: "Copiar o endereço" }));
    expect(writeText).toHaveBeenCalledWith(MCP_SERVER_URL);
    expect(await screen.findByText("Copiado", { selector: "[role=status]" })).toBeTruthy();
  });

  it("closes with a call that goes to the connection steps", async () => {
    await open(AiPage, "pt");
    expect(within(screen.getByRole("region", { name: pt.SiteAi.closing.title })).getByRole("link").getAttribute("href")).toBe("#conectar");
  });
});

describe("/accountants page", () => {
  const flat = { enabled: true, firstPaymentPercent: 30, recurringPercent: 30, commissionMonths: 12 };

  it("states the honest limits", async () => {
    const { container } = await open(AccountantsPage, "pt");
    for (const text of ["só para NFS-e", "Ele vem desligado", "NFSE_PROXY_NOT_AUTHORIZED", "Não confere antes", "em validação com o ambiente nacional"]) expect(container.textContent).toContain(text);
    expect(hrefs(container.querySelector("main")!)).toEqual(expect.arrayContaining(["/pt/docs/office", "/pt/docs/mcp", "/pt/docs/llms", "/pt/ai"]));
  });

  it("hides the referral column while there is no program", async () => {
    const { container } = await open(AccountantsPage, "pt");
    expect(container.textContent).not.toContain(pt.SiteAccountants.referral.title);
    expect(hrefs(container)).not.toContain("/pt/referrals");
  });

  it.each([
    ["pt", flat, "Ganhe 30% do que o cliente indicado pagar durante 12 meses."],
    ["en", { ...flat, firstPaymentPercent: 40, recurringPercent: 10, commissionMonths: 6 }, "Earn 40% of your referred client’s first payment and 10% of the following ones, for 6 months."],
  ] as const)("takes the referral rates from the rules (%s)", async (locale, current, sentence) => {
    rules.current = current;
    const { container } = await open(AccountantsPage, locale);
    expect(container.textContent).toContain(sentence);
    expect(hrefs(container.querySelector("main")!)).toContain(`/${locale}/referrals`);
  });
});

describe("sitemap and llms.txt", () => {
  it("lists both pages and describes them in llms.txt, in both languages", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const locale of ["pt", "en"] as const) {
      for (const path of ["ai", "accountants"]) {
        expect(urls).toContain(`https://www.corvo.tech/${locale}/${path}`);
        expect(buildLlmsTxt(locale)).toContain(`https://www.corvo.tech/${locale}/${path})`);
      }
    }
  });
});
