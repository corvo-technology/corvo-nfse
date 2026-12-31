import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CtaLink, MarketingShell, PageHero } from "@/components/marketing/blocks";
import { JsonLd } from "@/components/seo/json-ld";
import { nfeProductionEnabled } from "@/lib/nfe-availability";
import { fetchMunicipalities } from "@/lib/nfse-municipalities-server";
import { FAQ_PATH, siteFaqJsonLd, siteFaqSections } from "@/lib/site-faq";
import { SITE_NAME, SITE_URL, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

/** One answer depends on NFE_PRODUCTION_ENABLED, read at runtime: look again every minute. */
export const revalidate = 60;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "SiteFaqPage" });
  return pageMetadata({ locale, path: FAQ_PATH, title: t("meta.title"), absoluteTitle: true, description: t("meta.description") });
}

/**
 * Every question and answer is plain HTML text (no accordion that hides it from crawlers), each with an
 * anchor id so an answer can be linked. The JSON-LD is built from the same data module.
 */
export default async function FaqPage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "SiteFaqPage" });
  const live = nfeProductionEnabled();
  const municipalities = await fetchMunicipalities();
  const sections = siteFaqSections(locale, live, municipalities);
  const sectionTitle = "max-w-[760px] text-balance text-[clamp(26px,3.4vw,38px)] font-semibold leading-[1.08] tracking-[-0.03em] text-text";

  return (
    <MarketingShell>
      <JsonLd data={[breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url: pageUrl(locale, FAQ_PATH) }]), siteFaqJsonLd(locale, live, municipalities)]} />
      <PageHero
        eyebrow={t("hero.eyebrow")}
        title={t("hero.title")}
        lead={t("hero.lead")}
        actions={
          <>
            <CtaLink href={`/${locale}/start`} variant="primary">{t("hero.cta")}</CtaLink>
            <CtaLink href={`/${locale}/docs`} variant="secondary">{t("hero.docs")}</CtaLink>
          </>
        }
      />

      <nav aria-label={t("toc")} className="border-y border-border-soft px-6 py-8 sm:px-10">
        <div className="mx-auto max-w-[1120px]">
          <p className="font-mono text-[12px] uppercase tracking-[0.08em] text-text-3">{t("toc")}</p>
          <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[14.5px]">
            {sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`} className="text-text-2 underline-offset-4 transition-colors hover:text-text hover:underline">{section.title}</a>
              </li>
            ))}
          </ul>
        </div>
      </nav>

      {sections.map((section) => (
        <section key={section.id} aria-labelledby={section.id} className="scroll-mt-20 px-6 py-14 sm:px-10 sm:py-16">
          <div className="mx-auto max-w-[1120px]">
            <h2 id={section.id} className={`${sectionTitle} scroll-mt-20`}>{section.title}</h2>
            <div className="mt-8 grid gap-3.5 lg:grid-cols-2">
              {section.items.map((item) => (
                <article key={item.id} className="flex flex-col gap-2.5 rounded-[18px] border border-white/[0.08] bg-[#101010] p-6">
                  <h3 id={item.id} className="scroll-mt-24 text-[17px] font-semibold tracking-[-0.01em] text-text">
                    {item.question}{" "}
                    <a href={`#${item.id}`} aria-label={t("anchor")} className="ml-1 text-text-3 no-underline transition-colors hover:text-accent">#</a>
                  </h3>
                  <p className="text-[14.5px] leading-relaxed text-text-2">{item.answer}</p>
                  {item.link ? (
                    item.link.url.startsWith(pageUrl(locale)) ? (
                      <Link href={item.link.url.slice(SITE_URL.length)} className="mt-1 text-[13.5px] text-accent underline-offset-4 hover:underline">{item.link.label}</Link>
                    ) : (
                      <a href={item.link.url} target="_blank" rel="noopener noreferrer" className="mt-1 text-[13.5px] text-accent underline-offset-4 hover:underline">{item.link.label}</a>
                    )
                  ) : null}
                </article>
              ))}
            </div>
          </div>
        </section>
      ))}

      <section aria-labelledby="comecar" className="border-t border-border-soft px-6 py-16 sm:px-10 sm:py-24">
        <div className="mx-auto flex max-w-[1120px] flex-col items-start gap-5">
          <h2 id="comecar" className={sectionTitle}>{t("cta.title")}</h2>
          <p className="max-w-[560px] text-[17px] leading-relaxed text-text-2">{t("cta.body")}</p>
          <p className="max-w-[560px] text-[14px] leading-snug text-text-3">
            <span className="font-medium text-text-2">{t("more")}</span> {t("moreBody")}
          </p>
          <CtaLink href={`/${locale}/start`} variant="primary">{t("hero.cta")}</CtaLink>
        </div>
      </section>
    </MarketingShell>
  );
}
