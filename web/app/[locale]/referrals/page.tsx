import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PARTNER_FAQ_IDS, PartnersView, partnerParams } from "@/components/referrals/partners-view";
import { JsonLd } from "@/components/seo/json-ld";
import { REFERRAL_PATH, isFlatRate, rateMessageKey } from "@/lib/referral-pages";
import { requireReferralRules } from "@/lib/referral-rules";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

/** Rendered on each request: a build without the API must never publish a 404. The rules stay in the data cache. */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const rules = await requireReferralRules();
  if (!rules) return {};
  const t = await getTranslations({ locale, namespace: "SitePartners" });
  const rates = { first: rules.firstPaymentPercent, recurring: rules.recurringPercent, months: rules.commissionMonths };
  // The single-rate title already names Corvo: the layout suffix would repeat it.
  return pageMetadata({ locale, path: REFERRAL_PATH, title: t(rateMessageKey(rules, "meta.title"), rates), absoluteTitle: isFlatRate(rules), description: t(rateMessageKey(rules, "meta.description"), rates) });
}

export default async function ReferralProgramPage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const rules = await requireReferralRules();
  if (!rules) notFound();
  const t = await getTranslations({ locale, namespace: "SitePartners" });
  const values = partnerParams(rules, locale);

  // One source for the visible questions and the structured data.
  const faq = PARTNER_FAQ_IDS.map((id) => ({ id, question: t(`faq.items.${id}.q`), answer: t(`faq.items.${id}.a`, values) }));
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${pageUrl(locale, REFERRAL_PATH)}#faq`,
    mainEntity: faq.map((item) => ({ "@type": "Question", name: item.question, acceptedAnswer: { "@type": "Answer", text: item.answer } })),
  };

  return (
    <>
      <JsonLd data={breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url: pageUrl(locale, REFERRAL_PATH) }])} />
      <JsonLd data={faqJsonLd} />
      <PartnersView rules={rules} faq={faq} />
    </>
  );
}
