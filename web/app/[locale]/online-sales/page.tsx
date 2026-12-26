import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { SalesPage } from "@/components/sales/sales-page";
import { JsonLd } from "@/components/seo/json-ld";
import { fetchNfeStatus } from "@/lib/nfe-availability";
import { SALES_PATH, salesFaqJsonLd } from "@/lib/sales-faq";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

/** One FAQ answer depends on NFE_PRODUCTION_ENABLED, read at runtime: look again every minute. */
export const revalidate = 60;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "SiteSales.meta" });
  return pageMetadata({ locale, path: SALES_PATH, title: t("title"), description: t("description") });
}

export default async function Page({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "SiteSales" });
  const nfe = await fetchNfeStatus();
  return (
    <>
      <JsonLd data={breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url: pageUrl(locale, SALES_PATH) }])} />
      <JsonLd data={salesFaqJsonLd(locale, nfe)} />
      <SalesPage nfe={nfe} />
    </>
  );
}
