// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferralProgramProvider } from "@/components/referrals/program-context";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/pt/referrals", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ isAuthenticated: false, isLoading: false }) }));
const rules = { enabled: true, firstPaymentPercent: 30, recurringPercent: 30, commissionMonths: 12, holdDays: 30, minPayoutCents: 2000, attributionDays: 30, termsVersion: "2026-12-23" };
vi.mock("@/lib/referral-rules", () => ({ requireReferralRules: async () => rules, fetchReferralRules: async () => rules }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const messages = { pt: (await import("@/messages/pt.json")).default, en: (await import("@/messages/en.json")).default };
  return {
    setRequestLocale: () => {},
    getTranslations: async ({ locale, namespace }: { locale: "pt" | "en"; namespace: "SitePartners" }) => createTranslator({ locale, messages: messages[locale], namespace }),
  };
});

import ReferralProgramPage from "@/app/[locale]/referrals/page";

const show = async (locale: "pt" | "en") =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "pt" ? pt : en}>
      <ReferralProgramProvider enabled>{await ReferralProgramPage({ params: Promise.resolve({ locale }) })}</ReferralProgramProvider>
    </NextIntlClientProvider>,
  );
const text = (node: Element) => (node.textContent ?? "").replace(/\u00a0/g, " ");

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("partners page", () => {
  it.each(["pt", "en"] as const)("has one h1 and the sections in order, in %s", async (locale) => {
    const { container } = await show(locale);
    const t = (locale === "pt" ? pt : en).SitePartners;
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect([...container.querySelectorAll("main h2")].map((h2) => h2.textContent)).toEqual([
      t.simulator.title,
      t.card.title,
      t.steps.title,
      t.annual.titleFlat.replace("{first}", "30"),
      t.audience.title,
      t.faq.title,
      t.closing.title,
    ]);
  });

  it("points the hero button at the link card and keeps the consent to the terms there", async () => {
    const { container } = await show("pt");
    const main = container.querySelector("main")!;
    expect(within(main).getAllByRole("link", { name: "Pegar meu link" })[0].getAttribute("href")).toBe("#link");
    const card = container.querySelector<HTMLElement>("#link")!;
    expect(within(card).getByRole("button", { name: "Copiar meu link" })).toBeTruthy();
    expect(within(card).getByRole("link", { name: "termos do programa" }).getAttribute("href")).toBe("/pt/referral-terms");
    expect(within(main).getByRole("link", { name: "Ler os termos" }).getAttribute("href")).toBe("/pt/referral-terms");
  });

  it("simulates by number of people and plan, rounding each payment down", async () => {
    await show("pt");
    const slider = screen.getByRole("slider", { name: "Pessoas indicadas" });
    expect(slider.getAttribute("aria-valuetext")).toBe("5 pessoas no plano");
    const panel = () => {
      const tab = screen.getByRole("tab", { selected: true });
      return text(document.getElementById(tab.getAttribute("aria-controls")!)!);
    };
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Equipe");
    expect(panel()).toContain("R$ 2.158,20");
    fireEvent.change(slider, { target: { value: "1" } });
    expect(slider.getAttribute("aria-valuetext")).toBe("1 pessoa no plano");
    fireEvent.click(screen.getByRole("tab", { name: "Solo" }));
    // 30% of 59,90 is 17,97.
    expect(panel()).toContain("R$ 215,64");
    expect(panel()).toContain("R$ 17,97 por mês");
  });

  it("publishes the visible questions as structured data", async () => {
    const { container } = await show("pt");
    const faq = [...container.querySelectorAll('script[type="application/ld+json"]')].map((node) => JSON.parse(node.textContent!)).find((node) => node["@type"] === "FAQPage");
    const section = container.querySelector<HTMLElement>("#faq")!;
    expect([...section.querySelectorAll("h3")].map((h3) => h3.textContent)).toEqual(faq.mainEntity.map((item: { name: string }) => item.name));
    expect([...section.querySelectorAll("h3 + div")].map((node) => node.textContent)).toEqual(faq.mainEntity.map((item: { acceptedAnswer: { text: string } }) => item.acceptedAnswer.text));
  });

  it("never types a percent or a value of the rules in the copy", () => {
    expect(JSON.stringify([pt.SitePartners, en.SitePartners])).not.toMatch(/30%|R\$|\b12 (meses|months)/);
  });
});
