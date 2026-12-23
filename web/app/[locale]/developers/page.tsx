import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { DevelopersPage } from "@/components/developers/developers-page";
import { JsonLd } from "@/components/seo/json-ld";
import { fetchNfeStatus } from "@/lib/nfe-availability";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

const PATH = "/developers";

/** The hero says when NF-e and NFC-e are only in test, read at runtime: look again every minute. */
export const revalidate = 60;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "SiteDevelopers.meta" });
  return pageMetadata({ locale, path: PATH, title: t("title"), description: t("description") });
}

export default async function Page({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "SiteDevelopers" });
  const nfe = await fetchNfeStatus();
  return (
    <>
      <JsonLd data={breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url: pageUrl(locale, PATH) }])} />
      <DevelopersPage nfe={nfe} />
    </>
  );
}
