import { useLocale, useTranslations } from "next-intl";
import { formatBrl } from "@/lib/referrals";
import type { ReferralRules } from "@/lib/referral-rules";

export const REFERRAL_TERMS_SECTIONS = ["who", "rates", "none", "refunds", "payout", "taxes", "conduct", "suspension", "changes", "privacy"] as const;

/**
 * The program terms, with the values of the rules in force. Shown on the public page and inside the
 * dashboard (where they stay readable for participants with the program off). The version comes from
 * the API: changing the text means changing it there too.
 */
export function ReferralTermsContent({ rules }: { rules: ReferralRules }) {
  const t = useTranslations("ReferralTerms");
  const locale = useLocale();
  const values = {
    first: rules.firstPaymentPercent,
    recurring: rules.recurringPercent,
    months: rules.commissionMonths,
    days: rules.holdDays,
    attribution: rules.attributionDays,
    minimum: formatBrl(rules.minPayoutCents, locale),
  };
  const date = new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${rules.termsVersion.slice(0, 10)}T00:00:00Z`));

  return (
    <article className="flex flex-col gap-8">
      <header>
        <h1 className="text-[28px] font-semibold tracking-[-0.03em] sm:text-[32px]">{t("title")}</h1>
        <p className="mt-2 text-[14.5px] text-text-3">{t("version", { version: rules.termsVersion, date })}</p>
        <p className="mt-3 text-[14.5px] leading-[1.65] text-text-2">{t("intro")}</p>
      </header>
      {REFERRAL_TERMS_SECTIONS.map((key) => (
        <section key={key} aria-labelledby={`referral-${key}`}>
          <h2 id={`referral-${key}`} className="mb-2 text-[15px] font-semibold">{t(`sections.${key}.title`)}</h2>
          <p className="whitespace-pre-line text-[14.5px] leading-[1.65] text-text-2">{t(`sections.${key}.content`, values)}</p>
        </section>
      ))}
    </article>
  );
}
