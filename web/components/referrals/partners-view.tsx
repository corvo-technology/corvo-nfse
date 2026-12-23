import Link from "next/link";
import { NextIntlClientProvider, useLocale, useMessages, useTranslations } from "next-intl";
import { PartnerSimulator } from "@/components/referrals/partner-simulator";
import { ReferralSignupBlock } from "@/components/referrals/signup-block";
import { GreenCta, PaperSection, Rows, Section, SectionIntro } from "@/components/site/blocks";
import { Columns } from "@/components/site/columns";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SiteHero } from "@/components/site/hero";
import { BUTTON_GREEN, BUTTON_OUTLINE } from "@/components/site/ui";
import { NoBreakTerms } from "@/lib/blog/inline";
import { PLANS, chargeTotalCents } from "@/lib/plans-catalog";
import { REFERRAL_SIGNUP_HREF, REFERRAL_TERMS_PATH, annualCommissionCents, isFlatRate, rateMessageKey, referralExample } from "@/lib/referral-pages";
import type { ReferralRules } from "@/lib/referral-rules";
import { formatBrl } from "@/lib/referrals";

export const PARTNER_FAQ_IDS = ["when", "existing", "refund", "invoices"] as const;
const STEPS = ["copy", "signup", "pay", "withdraw"] as const;
const AUDIENCES = ["accountants", "agencies", "creators", "customers"] as const;

export interface PartnerFaqItem {
  id: (typeof PARTNER_FAQ_IDS)[number];
  question: string;
  answer: string;
}

/** Values of the program messages, all from the rules in force. */
export function partnerParams(rules: ReferralRules, locale: string) {
  return {
    first: rules.firstPaymentPercent,
    recurring: rules.recurringPercent,
    months: rules.commissionMonths,
    days: rules.holdDays,
    minimum: formatBrl(rules.minPayoutCents, locale).replace(/[.,]00$/, ""),
  };
}

export function PartnersView({ rules, faq }: { rules: ReferralRules; faq: PartnerFaqItem[] }) {
  const t = useTranslations("SitePartners");
  const locale = useLocale();
  const messages = useMessages() as unknown as {
    Common: Record<string, string>;
    ReferralLink: Record<string, string>;
    ApiErrors: Record<string, string>;
    SitePartners: { simulator: Record<string, string> };
  };
  // Only what the simulator and the copy block read in the browser.
  const clientMessages = {
    Common: messages.Common,
    ReferralLink: messages.ReferralLink,
    ApiErrors: Object.fromEntries(Object.entries(messages.ApiErrors).filter(([key]) => key.startsWith("referral_"))),
    SitePartners: { simulator: messages.SitePartners.simulator },
  };

  const values = partnerParams(rules, locale);
  const termsHref = `/${locale}${REFERRAL_TERMS_PATH}`;
  const flat = isFlatRate(rules);

  const equipe = PLANS.find((plan) => plan.slug === "equipe")!;
  const monthly = referralExample(rules, equipe.monthlyCents);
  const annualCharge = chargeTotalCents(equipe, "annual");
  const money = (cents: number) => formatBrl(cents, locale);
  const annualValues = {
    ...values,
    months: monthly.months,
    monthly: money(monthly.bars[0]),
    rest: money(monthly.bars[1] ?? 0),
    charge: money(annualCharge),
    discount: Math.round((1 - equipe.annualMonthlyCents / equipe.monthlyCents) * 100),
  };

  return (
    <div className="site-ui min-h-screen bg-bg font-sans text-text">
      <SiteHeader />
      <main>
        <NextIntlClientProvider locale={locale} messages={clientMessages}>
          <SiteHero
            title={t(rateMessageKey(rules, "hero.title"), values)}
            lead={t(rateMessageKey(rules, "hero.lead"), values)}
            actions={
              <>
                <a href="#link" className={BUTTON_GREEN}>{t("getLink")}</a>
                <Link href={termsHref} className={BUTTON_OUTLINE}>{t("hero.terms")}</Link>
              </>
            }
            note={t("hero.note")}
            aside={<PartnerSimulator rules={rules} />}
          />

          <Section id="link" labelledBy="partners-link" className="pt-0">
            <div className="grid items-start gap-10 min-[944px]:grid-cols-2">
              <SectionIntro id="partners-link" title={t("card.title")} />
              <div className="min-w-0 rounded-[10px] border border-border-strong bg-[#101010] p-6">
                <ReferralSignupBlock termsVersion={rules.termsVersion} termsHref={termsHref} signupLabel={t("getLink")} />
              </div>
            </div>
          </Section>
        </NextIntlClientProvider>

        <Section labelledBy="partners-steps" className="pt-0">
          <SectionIntro id="partners-steps" title={t("steps.title")} />
          <Columns
            numbered
            cols={4}
            className="mt-10"
            items={STEPS.map((key) => ({ key, title: t(`steps.${key}.title`), body: t(key === "pay" ? rateMessageKey(rules, "steps.pay.body") : `steps.${key}.body`, values) }))}
          />
        </Section>

        <PaperSection labelledBy="partners-annual">
          <SectionIntro id="partners-annual" title={t(rateMessageKey(rules, "annual.title"), values)} tone="paper" />
          <Columns
            tone="paper"
            cols={2}
            className="mt-10"
            items={[
              { key: "monthly", title: t("annual.monthlyTitle"), figure: money(monthly.totalCents), body: t(rateMessageKey(rules, "annual.monthlyBody"), annualValues) },
              { key: "annual", title: t("annual.annualTitle"), figure: money(annualCommissionCents(rules, annualCharge)), body: t("annual.annualBody", annualValues) },
            ]}
          />
          <p className="mt-4 text-pretty text-[16px] leading-[1.55] text-ink-2">{t(flat ? "annual.noteFlat" : "annual.note", annualValues)}</p>
        </PaperSection>

        <Section labelledBy="partners-audience">
          <SectionIntro id="partners-audience" title={t("audience.title")} />
          <Rows className="mt-10" items={AUDIENCES.map((key) => ({ key, title: t(`audience.${key}.title`), body: <p><NoBreakTerms text={t(`audience.${key}.body`)} /></p> }))} />
        </Section>

        <Section id="faq" labelledBy="partners-faq" className="pt-0">
          <SectionIntro id="partners-faq" title={t("faq.title")} />
          <Rows className="mt-10" items={faq.map((item) => ({ key: item.id, title: item.question, body: <p><NoBreakTerms text={item.answer} /></p> }))} />
        </Section>

        <GreenCta title={t("closing.title")} lead={t("closing.lead")} cta={t("getLink")} href={REFERRAL_SIGNUP_HREF} />
      </main>
      <SiteFooter />
    </div>
  );
}
