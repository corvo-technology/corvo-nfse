import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CardSection, CtaLink, MarketingShell, PageHero } from "@/components/marketing/blocks";
import { PLANS, chargeTotalCents, type PlanSlug } from "@/lib/plans-catalog";
import { PRICING_FAQ_IDS, PRICING_PATH, brl, pricingJsonLd, pricingParams } from "@/lib/pricing-page";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

const INCLUDES = ["nfse", "companies", "email", "mcp", "webhooks", "downloads"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "PricingPage" });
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
  const t = await getTranslations({ locale, namespace: "PricingPage" });
  const plansT = await getTranslations({ locale, namespace: "Pricing" });
  const values = pricingParams(locale);
  const nf = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US");

  const faq = PRICING_FAQ_IDS.map((id) => ({ id, question: t(`faq.items.${id}.q`), answer: t(`faq.items.${id}.a`, values) }));

  const jsonLd = pricingJsonLd({
    locale,
    description: t("meta.description", values),
    crumbs: [
      { name: SITE_NAME, url: pageUrl(locale) },
      { name: t("crumb"), url: pageUrl(locale, PRICING_PATH) },
    ],
    faq,
    freeOfferName: t("extras.items.free.title"),
  });

  return (
    <MarketingShell jsonLd={jsonLd}>
      <PageHero
        eyebrow={t("hero.eyebrow")}
        title={t("hero.title")}
        lead={t("hero.lead")}
        actions={
          <>
            <CtaLink href="/login?mode=signup" variant="primary">{t("hero.cta")}</CtaLink>
            <CtaLink href={`/${locale}/docs`} variant="secondary">{t("hero.docs")}</CtaLink>
          </>
        }
      />

      <section aria-labelledby="planos" className="mx-auto max-w-[1120px] px-6 pb-16 sm:px-10 sm:pb-20">
        <h2 id="planos" className="text-balance text-[clamp(30px,4vw,48px)] font-semibold leading-[1.04] tracking-[-0.035em] text-text">{t("plans.title")}</h2>
        <p className="mt-3 max-w-[640px] text-[16px] leading-relaxed text-text-2">{t("plans.lead", values)}</p>
        <ul aria-label={t("plans.listLabel")} className="mt-10 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {PLANS.map((plan) => {
            const slug: PlanSlug = plan.slug;
            return (
              <li key={slug} className="flex flex-col gap-3 rounded-[18px] border border-white/[0.08] bg-[#101010] p-6 shadow-[0_24px_50px_-26px_rgba(0,0,0,0.95)]">
                <h3 className="font-mono text-[13px] uppercase tracking-[0.08em] text-text-3">{plansT(`plans.${slug}.name`)}</h3>
                <p className="text-[32px] font-semibold tracking-[-0.03em] text-text">{t("plans.monthly", { price: brl(plan.monthlyCents) })}</p>
                <p className="text-[14.5px] font-medium text-text">{t("plans.notes", { count: nf.format(plan.credits) })}</p>
                <p className="text-[13.5px] leading-snug text-text-2">
                  {t("plans.annual", { price: brl(plan.annualMonthlyCents) })}. {t("plans.annualTotal", { total: brl(chargeTotalCents(plan, "annual")) })}
                </p>
                <ul className="mt-2 flex flex-col gap-1.5 border-t border-white/[0.06] pt-4 text-[13.5px] leading-snug text-text-2">
                  {INCLUDES.map((key) => (
                    <li key={key}>{plansT(`plans.${slug}.includes.${key}`)}</li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      </section>

      <CardSection
        id="extras"
        title={t("extras.title")}
        items={(["free", "avulso", "test"] as const).map((key) => ({ key, title: t(`extras.items.${key}.title`), body: t(`extras.items.${key}.body`, values) }))}
      />

      <section aria-labelledby="regras" className="border-y border-border-soft px-6 py-16 sm:px-10 sm:py-20">
        <div className="mx-auto grid max-w-[1120px] gap-10 lg:grid-cols-2">
          <div>
            <h2 id="regras" className="text-balance text-[clamp(26px,3.4vw,38px)] font-semibold leading-[1.06] tracking-[-0.03em] text-text">{t("counts.title")}</h2>
            <p className="mt-4 text-[16px] leading-relaxed text-text-2">{t("counts.body")}</p>
          </div>
          <div>
            <h2 className="text-balance text-[clamp(26px,3.4vw,38px)] font-semibold leading-[1.06] tracking-[-0.03em] text-text">{t("payment.title")}</h2>
            <p className="mt-4 text-[16px] leading-relaxed text-text-2">{t("payment.body")}</p>
          </div>
        </div>
      </section>

      <section aria-labelledby="faq" className="mx-auto max-w-[860px] px-6 py-16 sm:px-10 sm:py-20">
        <h2 id="faq" className="text-balance text-[clamp(30px,4vw,48px)] font-semibold leading-[1.04] tracking-[-0.035em] text-text">{t("faq.title")}</h2>
        <dl className="mt-10 flex flex-col gap-6">
          {faq.map((item) => (
            <div key={item.id} className="flex flex-col gap-2 border-b border-border-soft pb-6">
              <dt className="text-[18px] font-semibold text-text">{item.question}</dt>
              <dd className="text-[15.5px] leading-relaxed text-text-2">{item.answer}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="comecar" className="mx-auto flex max-w-[1120px] flex-col items-start gap-4 px-6 pb-20 sm:px-10 sm:pb-28">
        <h2 id="comecar" className="text-balance text-[clamp(28px,3.8vw,44px)] font-semibold leading-[1.06] tracking-[-0.035em] text-text">{t("cta.title")}</h2>
        <p className="max-w-[560px] text-[17px] leading-relaxed text-text-2">{t("cta.body")}</p>
        <CtaLink href="/login?mode=signup" variant="primary">{t("cta.button")}</CtaLink>
      </section>
    </MarketingShell>
  );
}
