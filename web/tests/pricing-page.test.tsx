// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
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
vi.mock("next/navigation", () => ({ usePathname: () => "/pt/pricing", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/site/header", () => ({ SiteHeader: () => <nav data-testid="nav" /> }));
vi.mock("@/components/site/footer", () => ({ SiteFooter: () => <footer data-testid="footer" /> }));

import PricingPage, { generateMetadata } from "@/app/[locale]/pricing/page";
import sitemap, { PAGES } from "@/app/sitemap";
import { PLANS } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { recommendForNotes } from "@/lib/plans-catalog";
import { buildLlmsTxt } from "@/lib/llms";
import { SITE_COPY } from "@/lib/seo";

const params = (locale: string) => ({ params: Promise.resolve({ locale }) });
const page = async (locale: "pt" | "en") => (
  <NextIntlClientProvider locale={locale} messages={locale === "pt" ? pt : en}>{await PricingPage(params(locale))}</NextIntlClientProvider>
);
const spaced = (value: string) => value.replace(/\u00a0/g, " ");
const text = (node: Element) => spaced(node.textContent ?? "");
afterEach(cleanup);

function jsonLd(html: string) {
  const raw = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1].replace(/&quot;/g, '"');
  return JSON.parse(raw) as { "@graph": Record<string, unknown>[] };
}

describe("pricing page", () => {
  it.each(["pt", "en"] as const)("renders every plan from the catalog in %s with a single h1", async (locale) => {
    const html = renderToStaticMarkup(await page(locale));
    expect(html.match(/<h1/g)).toHaveLength(1);
    for (const plan of PLANS) {
      expect(html).toContain(brl(plan.monthlyCents));
      expect(html).toContain(brl(plan.annualMonthlyCents));
    }
    expect(html).toContain('href="/login?mode=signup"');
  });

  it.each(["pt", "en"] as const)("Offer prices in the JSON-LD match the catalog in %s", async (locale) => {
    const graph = jsonLd(renderToStaticMarkup(await page(locale)))["@graph"];
    const software = graph.find((node) => node["@type"] === "SoftwareApplication")!;
    const paid = software.offers.filter((offer: { price: string }) => offer.price !== "0");
    expect(paid.map((offer: { price: string }) => offer.price)).toEqual(PLANS.map((plan) => (plan.monthlyCents / 100).toFixed(2)));
    expect(paid.every((offer: { priceCurrency: string }) => offer.priceCurrency === "BRL")).toBe(true);
    const faq = graph.find((node) => node["@type"] === "FAQPage")!;
    expect(faq.mainEntity).toHaveLength(6);
    expect(graph.find((node) => node["@type"] === "BreadcrumbList")!.itemListElement).toHaveLength(2);
  });

  it.each(["pt", "en"] as const)("shows the same questions on screen and in the JSON-LD, in %s", async (locale) => {
    const { container } = render(await page(locale));
    const faq = JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!)["@graph"].find((node: { "@type": string }) => node["@type"] === "FAQPage");
    const section = container.querySelector<HTMLElement>("#faq")!;
    expect([...section.querySelectorAll("h3")].map((h3) => h3.textContent)).toEqual(faq.mainEntity.map((item: { name: string }) => item.name));
    expect([...section.querySelectorAll("h3 + div")].map((body) => body.textContent)).toEqual(faq.mainEntity.map((item: { acceptedAnswer: { text: string } }) => item.acceptedAnswer.text));
  });

  it("opens with the answer for 180 invoices, already in the HTML", async () => {
    const html = renderToStaticMarkup(await page("pt"));
    expect(html).toContain("Quantas notas você emite por mês?");
    expect(html).toContain("Plano Equipe");
    // The yearly price, since that tab opens selected.
    expect(html).toContain("R$ 83,90</p>");
  });

  it("opens the calculator on the yearly price, recalculates on the slider and follows the tab", async () => {
    render(await page("pt"));
    const slider = screen.getByRole("slider", { name: "Notas de serviço por mês" });
    const result = () => text(screen.getByTestId("calculator-result"));
    const move = (value: number) => fireEvent.change(slider, { target: { value: String(value) } });
    expect(screen.getByRole("tab", { name: "Anual, 30% de desconto" }).getAttribute("aria-selected")).toBe("true");
    expect(slider.getAttribute("aria-valuetext")).toBe("180 notas");
    expect(result()).toContain("R$ 83,90");
    expect(result()).toContain("no plano anual");
    fireEvent.click(screen.getByRole("tab", { name: "Mensal" }));
    expect(result()).toContain("Plano Equipe");
    move(3);
    expect(result()).toContain("Só notas avulsas");
    expect(result()).toContain("R$ 2,97");
    move(120);
    expect(result()).toContain("Plano Solo + 20 avulsas");
    move(101);
    expect(result()).toContain("Plano Solo + 3 avulsas");
    move(1200);
    expect(result()).toContain("Plano Empresa");
    move(1500);
    expect(result()).toContain("Plano Escala");
    expect(result()).toContain("R$ 399,90");
    fireEvent.click(screen.getByRole("tab", { name: "Anual, 30% de desconto" }));
    expect(result()).toContain("R$ 279,90");
    expect(result()).toContain("no plano anual");
    expect(result()).not.toContain("R$ 399,90");
  });

  it("finds the cheapest option at the limits of the slider and of each plan", () => {
    const at = (notes: number) => recommendForNotes(notes, "monthly")!.option;
    expect(at(3)).toEqual({ planSlug: null, avulsoUnits: 3, totalCents: 297 });
    // 60 avulso notes cost 59,40; 61 cost 60,39, more than the Solo plan.
    expect(at(60).planSlug).toBeNull();
    expect(at(61).planSlug).toBe("solo");
    expect(at(100)).toEqual({ planSlug: "solo", avulsoUnits: 0, totalCents: 5990 });
    // One note over the quota still buys the minimum of three.
    expect(at(101)).toEqual({ planSlug: "solo", avulsoUnits: 3, totalCents: 6287 });
    expect(at(250)).toEqual({ planSlug: "equipe", avulsoUnits: 0, totalCents: 11_990 });
    expect(at(1200)).toEqual({ planSlug: "empresa", avulsoUnits: 0, totalCents: 23_990 });
    expect(at(1500)).toEqual({ planSlug: "escala", avulsoUnits: 0, totalCents: 39_990 });
    // Ten NF-e or cupons take one avulsa.
    expect(recommendForNotes(0, "monthly", 30)!.option).toEqual({ planSlug: null, avulsoUnits: 3, totalCents: 297 });
    expect(recommendForNotes(100, "monthly", 601)!.option).toEqual({ planSlug: "solo", avulsoUnits: 11, totalCents: 5990 + 11 * 99 });
    expect(recommendForNotes(0, "monthly", 0)).toBeNull();
  });

  it("shows the savings without cents, the yearly price on the monthly tab and the charge under each button", async () => {
    const { container } = render(await page("pt"));
    const [annual, monthly] = [...container.querySelectorAll<HTMLElement>('#pricing [role="tabpanel"]')];
    const savings = { solo: "R$ 216", equipe: "R$ 432", empresa: "R$ 864", escala: "R$ 1.440" } as const;
    for (const plan of PLANS) {
      const card = (panel: HTMLElement) => panel.querySelector<HTMLElement>(`[data-plan="${plan.slug}"]`)!;
      const below = (panel: HTMLElement) => text(card(panel).querySelector("a")!.nextElementSibling as HTMLElement);
      expect(text(card(annual))).toContain(`Economize ${savings[plan.slug]} por ano`);
      expect(text(card(monthly))).toContain(spaced(`No anual, ${brl(plan.annualMonthlyCents)} por mês`));
      expect(below(annual)).toBe(spaced(`${brl(plan.annualMonthlyCents * 12)} uma vez por ano`));
      expect(below(monthly)).toBe("Cobrado todo mês");
    }
  });

  it("keeps the plans, the extras and the closing call, with the docs link", async () => {
    const { container } = render(await page("pt"));
    expect([...container.querySelectorAll("main h2")].map((h2) => h2.textContent)).toEqual(["Planos", "Notas grátis, avulsas e de teste", "Sem letra miúda", "Comece com 5 notas grátis."]);
    const extras = container.querySelector<HTMLElement>("#extras")!;
    expect(text(extras)).toContain("Avulsas a R$ 0,99");
    expect(text(extras)).toContain("A partir de 3 notas");
    expect(within(container.querySelector<HTMLElement>("#pricing")!).getByRole("link", { name: "Ver a documentação" }).getAttribute("href")).toBe("/pt/docs");
    expect(container.querySelector("#planos")).toBeTruthy();
    expect(JSON.stringify([pt.SitePricing, en.SitePricing])).not.toMatch(/59[.,]90|0[.,]99/);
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
