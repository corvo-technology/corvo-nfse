import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountantsPage, OFFICE_FAQ, OFFICE_STEPS } from "@/components/accountants/accountants-page";
import { explainerJsonLd, explainerMetadataInput, type Translate } from "@/components/marketing/explainer-page";
import { JsonLd } from "@/components/seo/json-ld";
import { fetchReferralRules } from "@/lib/referral-rules";
import { pageMetadata, seoLocale } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

const PATH = "/accountants";

/** The referral column follows the program rules, read at runtime: look again every minute. */
export const revalidate = 60;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "SiteAccountants" });
  return pageMetadata({ locale, path: PATH, ...explainerMetadataInput(t as unknown as Translate) });
}

export default async function Page({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const t = (await getTranslations({ locale, namespace: "SiteAccountants" })) as unknown as Translate;
  const referral = await fetchReferralRules(revalidate);
  return (
    <>
      <JsonLd data={explainerJsonLd(t, { path: PATH, steps: OFFICE_STEPS, faq: OFFICE_FAQ }, locale)} />
      <AccountantsPage referral={referral} />
    </>
  );
}
