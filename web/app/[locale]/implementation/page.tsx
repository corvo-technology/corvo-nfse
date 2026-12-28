import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ImplementationPage } from "@/components/implementation/implementation-page";
import { JsonLd } from "@/components/seo/json-ld";
import { fetchDeploymentConfig } from "@/lib/deployment-config";
import { IMPLEMENTATION_FAQ, IMPLEMENTATION_PATH, implementationFaqJsonLd } from "@/lib/implementation";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

/** Rendered on each request: the mode and the Turnstile key are read at runtime, not at build time. */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "SiteImplementation.meta" });
  return pageMetadata({ locale, path: IMPLEMENTATION_PATH, title: t("title"), description: t("description") });
}

/** Only the cloud sells this: on a self-hosted install the page does not exist. */
export default async function Page({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const config = await fetchDeploymentConfig();
  if (config.deploymentMode !== "cloud") notFound();
  const t = await getTranslations({ locale, namespace: "SiteImplementation" });
  const faq = IMPLEMENTATION_FAQ.map((key) => ({ q: t(`faq.items.${key}.q`), a: t(`faq.items.${key}.a`) }));
  return (
    <>
      <JsonLd data={breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url: pageUrl(locale, IMPLEMENTATION_PATH) }])} />
      <JsonLd data={implementationFaqJsonLd(locale, faq)} />
      <ImplementationPage siteKey={config.turnstileSiteKey} />
    </>
  );
}
