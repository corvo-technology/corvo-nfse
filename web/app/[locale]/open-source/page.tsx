import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { MarketingShell, PageHero, PRIMARY_LINK, SECONDARY_LINK } from "@/components/marketing/blocks";
import { JsonLd } from "@/components/seo/json-ld";
import { CloudLink } from "@/components/site/cloud-only";
import { IMPLEMENTATION_PATH } from "@/lib/implementation";
import { AVULSO_MIN_UNITS, AVULSO_UNIT_CENTS, PLANS } from "@/lib/plans-catalog";
import { PRICING_PATH, brl } from "@/lib/pricing-page";
import { REPO_URL, SELF_HOSTING_URL } from "@/lib/repo";
import { FAQ_PATH } from "@/lib/site-faq";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

const PATH = "/open-source";
const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;
const ROWS = ["where", "infra", "updates", "backups", "keys", "billing", "signup", "invoices", "api", "requirements", "support", "license"] as const;
const SIDES = ["cloud", "self"] as const;
const BULLETS = ["a", "b", "c"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "OpenSourcePage" });
  return pageMetadata({ locale, path: PATH, title: t("meta.title"), description: t("meta.description") });
}

/** Cloud or self-hosted: the answer on top and the comparison as a real HTML table. Facts come from SELF_HOSTING.md. */
export default async function OpenSourcePage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "OpenSourcePage" });
  const prices = {
    from: brl(Math.min(...PLANS.map((plan) => plan.monthlyCents))),
    unit: brl(AVULSO_UNIT_CENTS),
    min: String(AVULSO_MIN_UNITS),
  };
  const sectionTitle = "max-w-[760px] text-balance text-[clamp(28px,3.8vw,44px)] font-semibold leading-[1.06] tracking-[-0.035em] text-text";
  const inline = "text-accent underline-offset-4 hover:underline";
  const links = [
    { key: "github", href: REPO_URL, external: true },
    { key: "guide", href: SELF_HOSTING_URL, external: true },
    { key: "pricing", href: `/${locale}${PRICING_PATH}`, external: false },
    { key: "faq", href: `/${locale}${FAQ_PATH}`, external: false },
  ] as const;

  return (
    <MarketingShell>
      <JsonLd data={breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url: pageUrl(locale, PATH) }])} />
      <PageHero
        eyebrow={t("hero.eyebrow")}
        title={t("hero.title")}
        lead={t("hero.lead")}
        actions={
          <>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className={PRIMARY_LINK}>{t("hero.github")}</a>
            <a href={SELF_HOSTING_URL} target="_blank" rel="noopener noreferrer" className={SECONDARY_LINK}>{t("hero.guide")}</a>
          </>
        }
      />

      <section aria-labelledby="comparacao" className="border-y border-border-soft px-6 py-16 sm:px-10 sm:py-20">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="comparacao" className={sectionTitle}>{t("table.title")}</h2>
          <div className="mt-10 overflow-x-auto rounded-[18px] border border-white/[0.08] bg-[#101010]">
            <table className="w-full min-w-[640px] border-collapse text-left text-[14.5px] leading-relaxed">
              <caption className="sr-only">{t("table.caption")}</caption>
              <thead>
                <tr className="border-b border-white/[0.08] text-text">
                  <th scope="col" className="w-[20%] p-4 font-semibold">{t("table.topic")}</th>
                  {SIDES.map((side) => (
                    <th key={side} scope="col" className="w-[40%] p-4 font-semibold">{t(`table.${side}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row} className="border-b border-white/[0.06] align-top last:border-0">
                    <th scope="row" className="p-4 font-medium text-text-3">{t(`table.rows.${row}.label`)}</th>
                    {SIDES.map((side) => (
                      <td key={side} className="p-4 text-text-2">{t(`table.rows.${row}.${side}`, prices)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-6 text-[15px] empty:hidden">
            <CloudLink href={`/${locale}${IMPLEMENTATION_PATH}`} className={inline}>{t("table.implementation")}</CloudLink>
          </p>
        </div>
      </section>

      <section aria-labelledby="quando-escolher" className="px-6 py-16 sm:px-10 sm:py-20">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="quando-escolher" className={sectionTitle}>{t("choose.title")}</h2>
          <div className="mt-10 grid gap-3.5 md:grid-cols-2">
            {SIDES.map((side) => (
              <div key={side} className="rounded-[18px] border border-white/[0.08] bg-[#101010] p-6">
                <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-text">{t(`choose.${side}.title`)}</h3>
                <ul className="mt-4 flex list-disc flex-col gap-2 pl-5 text-[14.5px] leading-relaxed text-text-2">
                  {BULLETS.map((id) => <li key={id}>{t(`choose.${side}.items.${id}`)}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="agpl" className="border-y border-border-soft px-6 py-16 sm:px-10 sm:py-20">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="agpl" className={sectionTitle}>{t("license.title")}</h2>
          <p className="mt-6 max-w-[760px] text-[17px] leading-relaxed text-text-2">
            {t("license.body")}{" "}
            <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer" className={inline}>{t("license.link")}</a>
          </p>
        </div>
      </section>

      <section aria-labelledby="continue" className="mx-auto max-w-[1120px] px-6 py-16 sm:px-10 sm:py-20">
        <h2 id="continue" className={sectionTitle}>{t("links.title")}</h2>
        <ul className="mt-8 flex flex-wrap gap-x-8 gap-y-3 text-[15px]">
          {links.map(({ key, href, external }) => (
            <li key={key}>
              {external ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className={inline}>{t(`links.${key}`)}</a>
              ) : (
                <Link href={href} className={inline}>{t(`links.${key}`)}</Link>
              )}
            </li>
          ))}
        </ul>
      </section>
    </MarketingShell>
  );
}
