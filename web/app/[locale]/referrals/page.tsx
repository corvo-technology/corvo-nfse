import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { MarketingShell, PageHero } from "@/components/marketing/blocks";
import { ReferralSignupBlock } from "@/components/referrals/signup-block";
import { JsonLd } from "@/components/seo/json-ld";
import { REFERRAL_PATH, REFERRAL_TERMS_PATH, isFlatRate, rateMessageKey, referralExample } from "@/lib/referral-pages";
import { requireReferralRules } from "@/lib/referral-rules";
import { formatBrl } from "@/lib/referrals";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

/** Rendered on each request: a build without the API must never publish a 404. The rules stay in the data cache. */
export const dynamic = "force-dynamic";

const STEPS = ["send", "signup", "pay", "receive"] as const;
const QUESTIONS = ["annual", "customer", "when", "existing", "refund", "invoices"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const rules = await requireReferralRules();
  if (!rules) return {};
  const t = await getTranslations({ locale, namespace: "ReferralPage" });
  const rates = { first: rules.firstPaymentPercent, recurring: rules.recurringPercent, months: rules.commissionMonths };
  // The single-rate title already names Corvo: the layout suffix would repeat it.
  return pageMetadata({ locale, path: REFERRAL_PATH, title: t(rateMessageKey(rules, "metaTitle"), rates), absoluteTitle: isFlatRate(rules), description: t(rateMessageKey(rules, "metaDescription"), rates) });
}

export default async function ReferralProgramPage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const rules = await requireReferralRules();
  if (!rules) notFound();
  const t = await getTranslations({ locale, namespace: "ReferralPage" });
  const messages = await getMessages({ locale });
  // Only what the copy block reads in the browser.
  const clientMessages = {
    Common: messages.Common,
    ReferralLink: messages.ReferralLink,
    ApiErrors: Object.fromEntries(Object.entries(messages.ApiErrors as Record<string, string>).filter(([key]) => key.startsWith("referral_"))),
  };

  const example = referralExample(rules);
  const money = (cents: number) => formatBrl(cents, locale).replace(/[.,]00$/, "");
  const values = {
    first: rules.firstPaymentPercent,
    recurring: rules.recurringPercent,
    months: rules.commissionMonths,
    days: rules.holdDays,
    minimum: money(rules.minPayoutCents),
  };
  const highest = Math.max(...example.bars, 1);
  const termsHref = `/${locale}${REFERRAL_TERMS_PATH}`;

  return (
    <MarketingShell>
      <JsonLd data={breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url: pageUrl(locale, REFERRAL_PATH) }])} />
      <PageHero
        eyebrow={t("eyebrow")}
        title={t(rateMessageKey(rules, "title"), values)}
        lead={t(rateMessageKey(rules, "lead"), values)}
        actions={<Link href={termsHref} className="text-[14.5px] text-accent underline underline-offset-4">{t("terms")}</Link>}
        aside={
          <div className="min-w-0 rounded-[18px] border border-white/[0.08] bg-[#101010] p-6 shadow-[0_24px_50px_-26px_rgba(0,0,0,0.95)]">
            <h2 className="mb-4 text-[19px] font-semibold tracking-[-0.01em]">{t("card.title")}</h2>
            <NextIntlClientProvider locale={locale} messages={clientMessages}>
              <ReferralSignupBlock termsVersion={rules.termsVersion} termsHref={termsHref} signupLabel={t("card.signup")} signupPrompt={t("card.prompt")} />
            </NextIntlClientProvider>
          </div>
        }
      />

      <section aria-labelledby="referral-example" className="border-y border-accent-border bg-accent-surface px-6 py-16 sm:px-10">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="referral-example" className="max-w-[640px] text-balance text-[clamp(28px,4vw,44px)] font-semibold leading-[1.06] tracking-[-0.035em]">
            {t("example.title", { monthly: money(example.monthlyCents), total: money(example.totalCents), months: example.months })}
          </h2>
          <div role="img" aria-label={t(rateMessageKey(rules, "example.chart"), { first: money(example.bars[0]), rest: money(example.bars[1] ?? 0), months: example.months, total: money(example.totalCents) })}>
          <ol aria-hidden className="mt-10 flex h-48 items-end gap-1.5 sm:gap-3">
            {example.bars.map((value, index) => (
              <li key={index} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
                <span className="whitespace-nowrap font-mono text-[8px] tracking-tighter text-text-2 sm:text-[11px] sm:tracking-normal">{money(value).replace(/^R\$\s?/, "")}</span>
                <span aria-hidden className={index === 0 || isFlatRate(rules) ? "w-full rounded-t-[4px] bg-accent" : "w-full rounded-t-[4px] bg-accent/45"} style={{ height: `${Math.max(4, (value / highest) * 78)}%` }} />
                <span className="font-mono text-[10px] text-text-3">{index + 1}</span>
              </li>
            ))}
          </ol>
          </div>
          <p className="mt-4 text-[13px] text-text-3">{t(rateMessageKey(rules, "example.note"), { ...values, first: isFlatRate(rules) ? money(example.bars[0]) : values.first })}</p>
        </div>
      </section>

      <section aria-labelledby="referral-steps" className="mx-auto max-w-[1120px] px-6 py-16 sm:px-10 sm:py-20">
        <h2 id="referral-steps" className="text-[clamp(28px,4vw,44px)] font-semibold tracking-[-0.035em]">{t("steps.title")}</h2>
        <ul className="mt-8 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step) => (
            <li key={step} className="rounded-[18px] border border-white/[0.08] bg-[#101010] p-6">
              <h3 className="text-[17px] font-semibold tracking-[-0.01em]">{t(`steps.${step}.title`)}</h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-text-2">{t(step === "pay" ? rateMessageKey(rules, "steps.pay.body") : `steps.${step}.body`, values)}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="referral-faq" className="mx-auto max-w-[760px] px-6 pb-20 sm:px-10">
        <h2 id="referral-faq" className="mb-6 text-[clamp(28px,4vw,44px)] font-semibold tracking-[-0.035em]">{t("faq.title")}</h2>
        <dl className="flex flex-col divide-y divide-border">
          {QUESTIONS.map((question) => (
            <div key={question} className="py-4">
              <dt className="text-[16px] font-medium">{t(`faq.${question}.q`)}</dt>
              <dd className="mt-2 text-[14.5px] leading-relaxed text-text-2">{t(question === "annual" ? rateMessageKey(rules, "faq.annual.a") : `faq.${question}.a`, values)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </MarketingShell>
  );
}
