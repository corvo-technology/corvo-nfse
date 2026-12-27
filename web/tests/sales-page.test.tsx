// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferralProgramProvider } from "@/components/referrals/program-context";
import { SalesPage } from "@/components/sales/sales-page";
import { LIVE_INTEGRATIONS } from "@/lib/integrations-catalog";
import { salesFaq, salesFaqJsonLd } from "@/lib/sales-faq";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/pt/online-sales", useRouter: () => ({ push: vi.fn() }) }));

const wrap = (locale: "en" | "pt") =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : pt}>
      <ReferralProgramProvider enabled={false}>
        <SalesPage nfe="live" />
      </ReferralProgramProvider>
    </NextIntlClientProvider>,
  );

afterEach(cleanup);

describe("online sales page", () => {
  it.each(["pt", "en"] as const)("has one h1 and the sections in order, in %s", (locale) => {
    const { container } = wrap(locale);
    const copy = (locale === "pt" ? pt : en).SiteSales;
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect([...container.querySelectorAll("main h2")].map((h2) => h2.textContent)).toEqual([
      copy.platforms.title,
      copy.share.title,
      copy.month.title,
      copy.faq.title,
      copy.closing.title,
    ]);
    expect(container.querySelector("#plataformas")).toBeTruthy();
  });

  it("has a tab for each live platform, with a link to its page", () => {
    wrap("pt");
    const list = screen.getByRole("tablist", { name: "Plataformas de venda" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Hotmart", "Kiwify", "Eduzz", "Monetizze", "Stripe", "Asaas", "Woovi", "AbacatePay", "PushinPay", "Pagar.me", "Mercado Pago"]);
    expect(tabs).toHaveLength(LIVE_INTEGRATIONS.length);
    fireEvent.click(tabs[6]);
    const panel = document.getElementById(tabs[6].getAttribute("aria-controls")!)!;
    expect(panel.style.visibility).toBe("");
    expect(panel.textContent).toContain("Devolução parcial é ignorada.");
    expect(panel.querySelector("a")!.getAttribute("href")).toBe("/pt/integrations/woovi");
    expect(screen.queryByText(/Em breve:/)).toBeNull();
  });

  it.each(["pt", "en"] as const)("shows every FAQ answer that goes into the structured data, in %s", (locale) => {
    const { container } = wrap(locale);
    const data = salesFaqJsonLd(locale, "live").mainEntity as { name: string; acceptedAnswer: { text: string } }[];
    expect(data).toHaveLength(4);
    for (const { name, acceptedAnswer } of data) {
      expect(container.textContent).toContain(name);
      expect(container.textContent).toContain(acceptedAnswer.text);
    }
  });

  it("says when NF-e and NFC-e are only in test", () => {
    expect(salesFaq("pt", "test")[1].answer).toContain("só em teste");
    expect(salesFaq("pt", "live")[1].answer).not.toContain("só em teste");
  });

  it("points the menu and the footer to the new pages", () => {
    wrap("pt");
    const [nav] = screen.getAllByRole("navigation", { name: "Navegação principal", hidden: true });
    expect(within(nav).getByRole("link", { name: "Vendas online" }).getAttribute("href")).toBe("/pt/online-sales");
    expect(within(nav).getByRole("link", { name: "Desenvolvedores" }).getAttribute("href")).toBe("/pt/developers");
    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.getByRole("link", { name: "Vendas online" }).getAttribute("href")).toBe("/pt/online-sales");
    expect(footer.getByRole("link", { name: "Integrações" }).getAttribute("href")).toBe("/pt/integrations");
    expect(footer.getByRole("link", { name: "Documentação" }).getAttribute("href")).toBe("/pt/docs");
  });
});
