import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CtaLink, MarketingShell, PageHero } from "@/components/marketing/blocks";
import { RoadmapBoard } from "@/components/roadmap/roadmap-board";
import { JsonLd } from "@/components/seo/json-ld";
import { fetchDeploymentConfig } from "@/lib/deployment-config";
import { ROADMAP_PATH } from "@/lib/roadmap";
import { fetchPublicRoadmap } from "@/lib/roadmap-public";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

/**
 * Rendered on each request: a build without the API must never publish the "unavailable" notice. The
 * list itself stays in the data cache for about a minute (`fetchPublicRoadmap`).
 */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "SiteRoadmapPage" });
  return pageMetadata({ locale, path: ROADMAP_PATH, title: t("meta.title"), absoluteTitle: true, description: t("meta.description") });
}

/**
 * The public roadmap: the same four columns as the dashboard, read only. Liking and suggesting need an
 * account, so the call to action goes to the dashboard. Only the cloud has a roadmap (else 404). If the
 * API cannot be reached and no list was ever loaded, the page says so instead of failing (never a 500).
 */
export default async function RoadmapPage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const config = await fetchDeploymentConfig();
  if (config.deploymentMode !== "cloud") notFound();
  const [t, items] = await Promise.all([getTranslations({ locale, namespace: "SiteRoadmapPage" }), fetchPublicRoadmap()]);

  return (
    <MarketingShell>
      <JsonLd data={breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url: pageUrl(locale, ROADMAP_PATH) }])} />
      <PageHero
        eyebrow={t("hero.eyebrow")}
        title={t("hero.title")}
        lead={t("hero.lead")}
        actions={<CtaLink href="/app/roadmap" variant="primary">{t("hero.cta")}</CtaLink>}
      />
      <section className="px-6 pb-20 sm:px-10">
        <div className="mx-auto max-w-[1120px]">
          {items ? (
            <RoadmapBoard items={items} interactive={false} />
          ) : (
            <div role="status" className="rounded-[18px] border border-white/[0.08] bg-[#101010] p-6">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-text">{t("unavailable.title")}</h2>
              <p className="mt-2 text-[14.5px] leading-relaxed text-text-2">{t("unavailable.body")}</p>
            </div>
          )}
        </div>
      </section>
    </MarketingShell>
  );
}
