import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { MarketingShell } from "@/components/marketing/blocks";
import { StatusView, type StatusTranslator } from "@/components/status/status-view";
import { fetchDeploymentConfig } from "@/lib/deployment-config";
import { pageMetadata, seoLocale } from "@/lib/seo";
import { fetchGovernment, fetchMeasurements, minutesSince } from "@/lib/status";

type Props = { params: Promise<{ locale: string }> };

/** Rendered on each request; the measurements themselves are kept for a minute (`lib/status`). */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "SiteStatusPage" });
  return pageMetadata({ locale, path: "/status", title: t("meta.title"), description: t("meta.description") });
}

/**
 * Whether Corvo is up, without counting the government's failures. The measurements are of the cloud,
 * so a self-hosted instance has no such page (404). `DEPLOYMENT_MODE` answers even with the API down,
 * which is when this page matters.
 */
export default async function StatusPage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  if (process.env.DEPLOYMENT_MODE === "self_hosted") notFound();
  if ((await fetchDeploymentConfig()).deploymentMode !== "cloud") notFound();
  const [t, data, government] = await Promise.all([getTranslations({ locale, namespace: "SiteStatusPage" }), fetchMeasurements(), fetchGovernment()]);

  return (
    <MarketingShell>
      <StatusView t={t as unknown as StatusTranslator} locale={locale} data={data} government={government} minutes={data ? minutesSince(data.readAt) : 0} />
    </MarketingShell>
  );
}
