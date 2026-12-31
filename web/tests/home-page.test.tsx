// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomePage } from "@/components/home/home-page";
import { ReferralProgramProvider } from "@/components/referrals/program-context";
import { PLANS, yearlySavingsCents } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/pt", useRouter: () => ({ push: vi.fn() }) }));

const wrap = (locale: "en" | "pt", referral = false) =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : pt}>
      <ReferralProgramProvider enabled={referral}>
        <HomePage />
      </ReferralProgramProvider>
    </NextIntlClientProvider>,
  );
const hrefs = (scope: HTMLElement) => [...scope.querySelectorAll("a")].map((a) => a.getAttribute("href"));

afterEach(cleanup);

describe("home page", () => {
  it.each(["pt", "en"] as const)("has one h1 and the sections in order, in %s", (locale) => {
    const { container } = wrap(locale);
    const home = (locale === "pt" ? pt : en).Home;
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect([...container.querySelectorAll("main h2")].map((h2) => h2.textContent)).toEqual([
      home.cases.title,
      home.steps.title,
      home.panel.title,
      home.after.title,
      home.ai.title,
      home.proof.title,
      (locale === "pt" ? pt : en).Site.plans.title,
      (locale === "pt" ? pt : en).LandingFaq.title,
      home.closing.title,
    ]);
    expect(container.querySelector("#como-funciona")).toBeTruthy();
    expect(container.textContent).not.toMatch(/Quem já usa/);
  });

  it("switches the hero examples with the mouse and the keyboard", () => {
    wrap("pt");
    const list = screen.getByRole("tablist", { name: "Formas de emitir" });
    const tab = (name: string) => within(list).getByRole("tab", { name });
    expect(tab("Vendi online").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(tab("Pedi à IA"));
    expect(tab("Pedi à IA").getAttribute("aria-selected")).toBe("true");
    const panel = document.getElementById(tab("Pedi à IA").getAttribute("aria-controls")!)!;
    expect(panel.getAttribute("role")).toBe("tabpanel");
    expect(panel.style.visibility).toBe("");
    expect(panel.textContent).toContain("Posso emitir?");
    fireEvent.keyDown(tab("Pedi à IA"), { key: "ArrowRight" });
    expect(tab("Usei a API").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("Usei a API"));
    fireEvent.keyDown(tab("Usei a API"), { key: "ArrowRight" });
    expect(tab("Vendi online").getAttribute("aria-selected")).toBe("true");
  });

  it("takes every plan price and quota from the catalog, monthly and yearly", () => {
    const { container } = wrap("pt");
    const pricing = container.querySelector<HTMLElement>("#pricing")!;
    const [annual, monthly] = [...pricing.querySelectorAll<HTMLElement>('[role="tabpanel"]')];
    for (const plan of PLANS) {
      const row = (panel: HTMLElement) => panel.querySelector(`[data-plan="${plan.slug}"]`)!.textContent!;
      expect(row(monthly)).toContain(brl(plan.monthlyCents));
      const nf = new Intl.NumberFormat("pt-BR");
      expect(row(monthly)).toContain(plan.quota ? `${nf.format(plan.quota.services)} notas de serviço+ ${nf.format(plan.quota.products)} NF-e ou cupons` : "Notas ilimitadasServiço, produto e cupom");
      expect(row(monthly)).toContain(plan.quota ? "por mês" : "sem limite por mês");
      expect(row(annual)).toContain(brl(plan.annualMonthlyCents));
      expect(row(annual)).toContain(`${brl(plan.annualMonthlyCents * 12)} uma vez por ano`);
      expect(row(monthly)).toContain(`No anual, ${brl(plan.annualMonthlyCents)} por mês`);
    }
    expect(within(pricing).getByRole("tab", { name: "Anual, 30% de desconto" })).toBeTruthy();
    expect(pricing.textContent).toContain("Passou do limite ou não tem plano? Cada avulsa custa R$ 0,99 e vale 1 nota de serviço, ou 10 NF-e ou cupons.");
    expect(within(pricing).getByRole("link", { name: "O Escala segue a política de uso justo." }).getAttribute("href")).toBe("/pt/terms#section-s8a");
    expect(JSON.stringify([pt.Home, pt.Site, en.Home, en.Site])).not.toMatch(/(41|59)[.,]90|0[.,]99|216[.,]00/);
  });

  it("shows the yearly tab first and already selected", () => {
    const { container } = wrap("pt");
    const tabs = within(container.querySelector<HTMLElement>("#pricing")!).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Anual, 30% de desconto", "Mensal"]);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    expect(document.getElementById(tabs[0].getAttribute("aria-controls")!)!.style.visibility).toBe("");
  });

  it("shows the full price and the yearly savings", () => {
    const { container } = wrap("pt");
    const [annual, monthly] = [...container.querySelectorAll<HTMLElement>('#pricing [role="tabpanel"]')];
    const expected = {
      solo: [21_600, "R$ 216"],
      equipe: [43_200, "R$ 432"],
      empresa: [86_400, "R$ 864"],
      escala: [144_000, "R$ 1.440"],
    } as const;
    for (const plan of PLANS) {
      const [savings, shownSavings] = expected[plan.slug];
      const card = (panel: HTMLElement) => panel.querySelector<HTMLElement>(`[data-plan="${plan.slug}"]`)!;
      expect(yearlySavingsCents(plan)).toBe(savings);
      expect(card(annual).querySelector("s")!.textContent).toBe(brl(plan.monthlyCents));
      expect(card(annual).querySelector("s")!.parentElement!.textContent).toBe(`Preço no plano mensal ${brl(plan.monthlyCents)}`);
      expect(card(annual).textContent).toContain(`Economize ${shownSavings} por ano`);
      // The charge sits right below the button, in both cycles.
      expect(card(annual).querySelector("a")!.nextElementSibling!.textContent).toBe(`${brl(plan.annualMonthlyCents * 12)} uma vez por ano`);
      expect(card(monthly).querySelector("a")!.nextElementSibling!.textContent).toBe("Cobrado todo mês");
      expect(card(monthly).querySelector("s")).toBeNull();
      expect(card(monthly).textContent).not.toContain("Economize");
    }
  });

  it.each(["pt", "en"] as const)("lists the same features in every card, in %s", (locale) => {
    const { container } = wrap(locale);
    const { included, features } = (locale === "pt" ? pt : en).Site.plans;
    const cards = [...container.querySelectorAll<HTMLElement>("#pricing [data-plan]")];
    expect(cards).toHaveLength(PLANS.length * 2);
    for (const card of cards) {
      expect(card.textContent).toContain(included);
      expect([...card.querySelectorAll("li")].map((li) => li.textContent)).toEqual(Object.values(features));
      expect(card.querySelectorAll('li svg[aria-hidden="true"]')).toHaveLength(Object.keys(features).length);
    }
  });

  it("names the live platforms and the ones to come", () => {
    wrap("pt");
    const strip = screen.getByRole("region", { name: "Plataformas integradas" });
    expect(within(strip).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Stripe", "Hotmart", "Kiwify", "Eduzz", "Monetizze", "Woovi", "AbacatePay", "PushinPay", "Pagar.me", "Mercado Pago", "Asaas"]);
    expect(strip.textContent).not.toContain("Em breve");
  });

  it.each(["pt", "en"] as const)("keeps every footer link, in %s", (locale) => {
    wrap(locale, true);
    const footer = screen.getByRole("contentinfo");
    const paths = ["integrations", "ai", "pricing", "nfs-e", "nf-e", "nfc-e", "docs", "accountants", "referrals", "roadmap", "status", "security", "about", "faq", "terms", "privacy", "dpa", "open-source", "referral-terms"];
    for (const path of paths) expect(hrefs(footer)).toContain(`/${locale}/${path}`);
    expect(hrefs(footer)).toContain("/pt/blog");
    expect(hrefs(footer)).toContain("https://github.com/corvo-technology/corvo-nfse");
    expect(within(footer).getByRole("button", { name: (locale === "pt" ? pt : en).Footer.cookiePreferences })).toBeTruthy();
  });

  it("shows Parceiros only while the referral program is on", () => {
    wrap("pt");
    expect(screen.queryByRole("link", { name: "Parceiros", hidden: true })).toBeNull();
    cleanup();
    wrap("pt", true);
    expect(screen.getAllByRole("link", { name: "Parceiros", hidden: true })[0].getAttribute("href")).toBe("/pt/referrals");
  });

  it("opens and closes the mobile menu", () => {
    wrap("pt");
    const button = screen.getByRole("button", { name: "Abrir menu" });
    const menu = document.getElementById(button.getAttribute("aria-controls")!)!;
    expect(menu.hidden).toBe(true);
    fireEvent.click(button);
    expect(menu.hidden).toBe(false);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(button, { key: "Escape" });
    expect(menu.hidden).toBe(true);
  });
});
