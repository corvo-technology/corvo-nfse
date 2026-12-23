// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReferralsPage from "@/app/(dashboard)/app/referrals/page";
import ReferralProgramPage, { generateMetadata } from "@/app/[locale]/referrals/page";
import { ReferralTermsContent } from "@/components/referrals/terms-content";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

const messages = { pt, en };
type Locale = keyof typeof messages;

const flat = { enabled: true, firstPaymentPercent: 30, recurringPercent: 30, commissionMonths: 12, holdDays: 30, minPayoutCents: 2000, attributionDays: 30, termsVersion: "2026-12-23" };
const split = { ...flat, recurringPercent: 10 };

const fetchRules = vi.hoisted(() => vi.fn());
vi.mock("@/lib/referral-rules", () => ({ requireReferralRules: fetchRules, fetchReferralRules: fetchRules }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getMessages: async ({ locale }: { locale: Locale }) => messages[locale],
  getTranslations: async ({ locale, namespace }: { locale: Locale; namespace: "ReferralPage" }) => createTranslator({ locale, messages: messages[locale], namespace }),
}));
vi.mock("@/components/marketing/blocks", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PageHero: ({ title, lead }: { title: string; lead: string }) => <><h1>{title}</h1><p>{lead}</p></>,
}));
const mine = vi.hoisted(() => ({ summary: vi.fn(), commissions: vi.fn(), payouts: vi.fn() }));
vi.mock("@/lib/referrals", async (original) => ({ ...(await original<typeof import("@/lib/referrals")>()), referrals: mine }));

const withIntl = (locale: Locale, node: React.ReactNode) => <NextIntlClientProvider locale={locale} messages={messages[locale]}>{node}</NextIntlClientProvider>;
const text = (node: Element) => (node.textContent ?? "").replace(/\u00a0/g, " ");
const params = (locale: Locale) => ({ params: Promise.resolve({ locale }) });
const bars = (container: HTMLElement) => [...container.querySelectorAll("li > span[aria-hidden]")].map((bar) => bar.className);
afterEach(cleanup);

const SINGLE = {
  pt: {
    title: "Indique a Corvo e ganhe 30% por 12 meses",
    metaTitle: "Programa de indicação da Corvo: ganhe 30% por 12 meses",
    pageLead: "Você recebe 30% de tudo o que a pessoa indicada pagar durante 12 meses. O dinheiro cai por Pix.",
    lead: "Ganhe 30% de tudo o que a pessoa indicada pagar por 12 meses.",
    metadata: "Programa de indicação da Corvo: 30% de tudo o que a pessoa indicada pagar por 12 meses, com saque por Pix.",
    step: "São 30% de cada pagamento, seja plano ou notas avulsas.",
    payout: "Cada comissão libera em 30 dias. O saque começa em R$ 20.",
    annual: "Também 30%, sobre o valor total pago. Você recebe a comissão de uma vez.",
    terms: "30% de cada pagamento feito pela pessoa indicada, durante 12 meses a partir do primeiro pagamento dela. No plano anual, os 30% valem sobre o total pago.",
    example: "Uma indicação no plano Equipe rende R$ 431,64 em um ano",
    note: "São R$ 35,97 por mês, se a pessoa mantiver o plano mensal por 12 meses.",
    chart: "Gráfico de barras da comissão por mês: R$ 35,97 em cada mês, até o mês 12. Total de R$ 431,64.",
    missing: "Faltam R$ 20,00 para você poder sacar.",
    empty: "Você ainda não tem indicações. Envie seu link para a primeira pessoa.",
    split: /primeira mensalidade|um mês/,
  },
  en: {
    title: "Refer Corvo and earn 30% for 12 months",
    metaTitle: "Corvo referral program: earn 30% for 12 months",
    pageLead: "You get 30% of everything the person you refer pays for 12 months. The money arrives by Pix.",
    lead: "Earn 30% of everything the person you refer pays for 12 months.",
    metadata: "Corvo referral program: 30% of everything the referred person pays for 12 months, withdrawn by Pix.",
    step: "It is 30% of every payment, whether for a plan or one-off invoices.",
    payout: "Each commission is released in 30 days. Withdrawals start at R$20.",
    annual: "Also 30%, on the full amount paid. You get the commission all at once.",
    terms: "30% of every payment made by the person you refer, for 12 months from their first payment. On the annual plan, the 30% applies to the total paid.",
    example: "One referral on the Equipe plan earns you R$431.64 in a year",
    note: "That is R$35.97 a month, if the person keeps the monthly plan for 12 months.",
    chart: "Bar chart of the commission per month: R$35.97 in each month, up to month 12. R$431.64 in total.",
    missing: "R$20.00 more before you can withdraw.",
    empty: "You have no referrals yet. Send your link to the first person.",
    split: /first monthly fee|one month/,
  },
};

describe.each(["pt", "en"] as const)("referral texts (%s)", (locale) => {
  const expected = SINGLE[locale];

  it("says one sentence on the public page when both percents are equal, with equal bars", async () => {
    fetchRules.mockResolvedValue(flat);
    const metadata = await generateMetadata(params(locale));
    expect(metadata.title).toEqual({ absolute: expected.metaTitle });
    expect(metadata.description).toContain(expected.metadata);
    const { container } = render(await ReferralProgramPage(params(locale)));
    for (const sentence of [expected.title, expected.pageLead, expected.step, expected.payout, expected.annual, expected.example, expected.note]) expect(text(container)).toContain(sentence);
    expect(text(container)).not.toMatch(expected.split);
    expect(screen.getByRole("img").getAttribute("aria-label")?.replace(/\u00a0/g, " ")).toBe(expected.chart);
    expect(new Set(bars(container)).size).toBe(1);
  });

  it("says one sentence in the terms when both percents are equal", () => {
    const { container } = render(withIntl(locale, <ReferralTermsContent rules={flat} />));
    expect(text(container)).toContain(expected.terms);
  });

  it("keeps both percents when they differ", async () => {
    fetchRules.mockResolvedValue(split);
    expect((await generateMetadata(params(locale))).description).toContain("10%");
    const page = render(await ReferralProgramPage(params(locale)));
    expect(text(page.container)).toMatch(expected.split);
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/11[,.]99/);
    expect(new Set(bars(page.container)).size).toBe(2);
    cleanup();
    const terms = render(withIntl(locale, <ReferralTermsContent rules={split} />));
    expect(text(terms.container)).toMatch(expected.split);
    expect(text(terms.container)).toContain("10%");
  });

  it("follows the same rule in the dashboard", async () => {
    mine.commissions.mockResolvedValue([]);
    mine.payouts.mockResolvedValue([]);
    const summary = { participant: false, termsAccepted: false, code: null, pixKeyMask: null, balance: { availableCents: 0, pendingCents: 0, paidCents: 0, paidCount: 0, hasOpenPayout: false }, signups: 0, paying: 0 };
    for (const rules of [flat, split]) {
      mine.summary.mockResolvedValue({ ...summary, rules });
      const { container } = render(withIntl(locale, <ReferralsPage />));
      await screen.findByText(messages[locale].Referrals.how.title);
      if (rules === flat) {
        // Subtitle and the "they pay" step.
        expect(text(container)).toContain(expected.lead);
        expect(text(container)).toContain(expected.step);
        for (const sentence of [expected.payout, expected.missing, expected.empty]) expect(text(container)).toContain(sentence);
        expect(text(container)).not.toMatch(expected.split);
      } else {
        expect(text(container)).toMatch(expected.split);
      }
      cleanup();
    }
  });
});
