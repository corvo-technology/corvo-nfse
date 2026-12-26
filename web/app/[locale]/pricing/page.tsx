import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PricingView } from "@/components/pricing/pricing-view";
import { JsonLd } from "@/components/seo/json-ld";
import { PRICING_FAQ_IDS, PRICING_PATH, pricingJsonLd, pricingParams } from "@/lib/pricing-page";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "SitePricing" });
  return pageMetadata({
    locale,
    path: PRICING_PATH,
    title: t("meta.title"),
    description: t("meta.description", pricingParams(locale)),
  });
}

export default async function PricingPage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "SitePricing" });
  const values = pricingParams(locale);

  // One source for the visible questions and the structured data.
  const faq = PRICING_FAQ_IDS.map((id) => ({ id, question: t(`faq.items.${id}.q`), answer: t(`faq.items.${id}.a`, values) }));

  const jsonLd = pricingJsonLd({
    locale,
    description: t("meta.description", values),
    crumbs: [
      { name: SITE_NAME, url: pageUrl(locale) },
      { name: t("crumb"), url: pageUrl(locale, PRICING_PATH) },
    ],
    faq,
    freeOfferName: t("extras.free.title"),
  });

  return (
    <>
      <JsonLd data={jsonLd} />
      <PricingView faq={faq} />
    </>
  );
}
