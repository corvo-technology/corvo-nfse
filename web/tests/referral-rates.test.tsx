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
  getTranslations: async ({ locale, namespace }: { locale: Locale; namespace: "SitePartners" }) => createTranslator({ locale, messages: messages[locale], namespace }),
}));
vi.mock("@/components/site/header", () => ({ SiteHeader: () => null }));
vi.mock("@/components/site/footer", () => ({ SiteFooter: () => null }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ isAuthenticated: false, isLoading: false }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/pt/referrals" }));
const mine = vi.hoisted(() => ({ summary: vi.fn(), commissions: vi.fn(), payouts: vi.fn() }));
vi.mock("@/lib/referrals", async (original) => ({ ...(await original<typeof import("@/lib/referrals")>()), referrals: mine }));

const withIntl = (locale: Locale, node: React.ReactNode) => <NextIntlClientProvider locale={locale} messages={messages[locale]}>{node}</NextIntlClientProvider>;
const text = (node: Element) => (node.textContent ?? "").replace(/\u00a0/g, " ");
const params = (locale: Locale) => ({ params: Promise.resolve({ locale }) });
afterEach(cleanup);

const SINGLE = {
  pt: {
    title: "Indique a Corvo. Receba 30% por 12 meses.",
    metaTitle: "Programa de indicação da Corvo: ganhe 30% por 12 meses",
    pageLead: "Você ganha 30% de tudo o que a pessoa indicada pagar nos 12 meses a partir do primeiro pagamento dela. O dinheiro cai por Pix.",
    lead: "Ganhe 30% de tudo o que a pessoa indicada pagar por 12 meses.",
    metadata: "Programa de indicação da Corvo: 30% de tudo o que a pessoa indicada pagar por 12 meses, com saque por Pix.",
    publicStep: "Você ganha 30% de planos e notas avulsas.",
    step: "São 30% de cada pagamento, seja plano ou notas avulsas.",
    release: "A comissão libera em 30 dias. O mínimo é R$ 20.",
    payout: "Cada comissão libera em 30 dias. O saque começa em R$ 20.",
    annual: "E no plano anual? Também 30%.",
    terms: "30% de cada pagamento feito pela pessoa indicada, durante 12 meses a partir do primeiro pagamento dela. No plano anual, os 30% valem sobre o total pago.",
    sim: ["5 pessoas no plano", "R$ 2.158,20", "em 12 meses, ou R$ 179,85 por mês"],
    columns: ["R$ 431,64", "R$ 35,97 por mês durante 12 meses.", "R$ 302,04", "De uma vez, 30 dias depois do pagamento de R$ 1.006,80."],
    missing: "Faltam R$ 20,00 para você poder sacar.",
    empty: "Você ainda não tem indicações. Envie seu link para a primeira pessoa.",
    split: /primeira mensalidade|um mês/,
  },
  en: {
    title: "Refer Corvo. Earn 30% for 12 months.",
    metaTitle: "Corvo referral program: earn 30% for 12 months",
    pageLead: "You earn 30% of everything the person you refer pays in the 12 months from their first payment. The money arrives by Pix.",
    lead: "Earn 30% of everything the person you refer pays for 12 months.",
    metadata: "Corvo referral program: 30% of everything the referred person pays for 12 months, withdrawn by Pix.",
    publicStep: "You earn 30% on plans and single invoices.",
    step: "It is 30% of every payment, whether for a plan or one-off invoices.",
    release: "Commission is released after 30 days. The minimum is R$20.",
    payout: "Each commission is released in 30 days. Withdrawals start at R$20.",
    annual: "And on the yearly plan? Also 30%.",
    terms: "30% of every payment made by the person you refer, for 12 months from their first payment. On the annual plan, the 30% applies to the total paid.",
    sim: ["5 people on the plan", "R$2,158.20", "in 12 months, or R$179.85 a month"],
    columns: ["R$431.64", "R$35.97 a month for 12 months.", "R$302.04", "All at once, 30 days after the R$1,006.80 payment."],
    missing: "R$20.00 more before you can withdraw.",
    empty: "You have no referrals yet. Send your link to the first person.",
    split: /first monthly fee|one month/,
  },
};

describe.each(["pt", "en"] as const)("referral texts (%s)", (locale) => {
  const expected = SINGLE[locale];

  it("says one sentence on the public page when both percents are equal", async () => {
    fetchRules.mockResolvedValue(flat);
    const metadata = await generateMetadata(params(locale));
    expect(metadata.title).toEqual({ absolute: expected.metaTitle });
    expect(metadata.description).toContain(expected.metadata);
    const { container } = render(withIntl(locale, await ReferralProgramPage(params(locale))));
    for (const sentence of [expected.title, expected.pageLead, expected.publicStep, expected.release, expected.annual, ...expected.sim, ...expected.columns]) expect(text(container)).toContain(sentence);
    expect(text(container)).not.toMatch(expected.split);
  });

  it("says one sentence in the terms when both percents are equal", () => {
    const { container } = render(withIntl(locale, <ReferralTermsContent rules={flat} />));
    expect(text(container)).toContain(expected.terms);
  });

  it("keeps both percents when they differ", async () => {
    fetchRules.mockResolvedValue(split);
    expect((await generateMetadata(params(locale))).description).toContain("10%");
    const page = render(withIntl(locale, await ReferralProgramPage(params(locale))));
    expect(text(page.container)).toMatch(expected.split);
    // 35,97 in the first month and 11,99 in the next eleven; on the yearly plan, 1/12 at 30% and the rest at 10%.
    expect(text(page.container)).toMatch(/11[,.]99/);
    expect(text(page.container)).toMatch(/167[,.]86/);
    expect(text(page.container)).toMatch(/117[,.]46/);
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
