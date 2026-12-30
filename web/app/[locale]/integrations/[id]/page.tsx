import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CtaLink, MarketingShell, PageHero, SECONDARY_LINK } from "@/components/marketing/blocks";
import { JsonLd } from "@/components/seo/json-ld";
import { Inline } from "@/lib/blog/inline";
import { BLOG_LOCALE } from "@/lib/blog/registry";
import { postPath } from "@/lib/blog/seo";
import { type IntegrationGroup, LIVE_INTEGRATIONS, liveIntegration } from "@/lib/integrations-catalog";
import { SEO_LOCALES, SITE_NAME, SITE_URL, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string; id: string }> };

const INTEGRATIONS_PATH = "/integrations";
const FAQ_ITEMS = ["certificate", "refund", "mei", "pending", "twice", "verify"] as const;
const STEPS = ["connect", "paid", "refund"] as const;
const EVENT_ROWS = ["emit", "cancel", "extra", "verify"] as const;
/** Blog article about each group of platforms. The blog exists only in Portuguese, so only that page links it. */
const RELATED_POSTS: Record<IntegrationGroup, { slug: string; label: string }> = {
  info: { slug: "nota-fiscal-infoprodutor-hotmart-kiwify-eduzz-monetizze", label: "nota fiscal para infoprodutor" },
  pay: { slug: "nota-fiscal-automatica-para-cada-venda-integracoes", label: "nota fiscal automática para cada venda" },
};

export const dynamicParams = false;

/** One page per integration whose connector exists: the ones marked "soon" have no page. */
export function generateStaticParams() {
  return SEO_LOCALES.flatMap((locale) => LIVE_INTEGRATIONS.map((platform) => ({ locale, id: platform.id })));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: rawLocale, id } = await params;
  const platform = liveIntegration(id);
  if (!platform) notFound();
  const locale = seoLocale(rawLocale);
  const t = await getTranslations({ locale, namespace: "IntegrationPage" });
  return pageMetadata({
    locale,
    path: `${INTEGRATIONS_PATH}/${id}`,
    title: t(`platforms.${id}.title`),
    description: t(`platforms.${id}.desc`),
  });
}

export default async function IntegrationPage({ params }: Props) {
  const { locale: rawLocale, id } = await params;
  const platform = liveIntegration(id);
  if (!platform) notFound();
  const locale = seoLocale(rawLocale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "IntegrationPage" });
  const list = await getTranslations({ locale, namespace: "IntegrationsPage" });

  const { name } = platform;
  const emit = list(`platforms.${id}.emit`);
  const cancel = list(`platforms.${id}.cancel`);
  const verify = t(`platforms.${id}.verify`);
  const path = `${INTEGRATIONS_PATH}/${id}`;
  const related = RELATED_POSTS[platform.group];

  const faq = FAQ_ITEMS.map((item) => ({
    id: item,
    question: t(`faq.items.${item}.q`, { name }),
    answer: t(`faq.items.${item}.a`, { name, cancel, verify }),
  }));
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${pageUrl(locale, path)}#faq`,
    url: pageUrl(locale, path),
    inLanguage: locale === "pt" ? "pt-BR" : "en",
    isPartOf: { "@id": `${SITE_URL}/#website` },
    publisher: { "@id": `${SITE_URL}/#organization` },
    mainEntity: faq.map((entry) => ({ "@type": "Question", name: entry.question, acceptedAnswer: { "@type": "Answer", text: entry.answer } })),
  };
  const rows: Record<(typeof EVENT_ROWS)[number], string> = { emit, cancel, extra: list(`platforms.${id}.extra`), verify };
  const stepBodies: Record<(typeof STEPS)[number], string> = {
    connect: t(`platforms.${id}.connect`),
    paid: t("how.steps.paid.body", { emit }),
    refund: t("how.steps.refund.body", { cancel }),
  };

  return (
    <MarketingShell
      jsonLd={breadcrumbList([
        { name: SITE_NAME, url: pageUrl(locale) },
        { name: list("crumb"), url: pageUrl(locale, INTEGRATIONS_PATH) },
        { name, url: pageUrl(locale, path) },
      ])}
    >
      <JsonLd data={faqJsonLd} />
      <PageHero
        eyebrow={t("hero.eyebrow", { name })}
        title={t(`platforms.${id}.title`)}
        lead={t(`platforms.${id}.lead`)}
        actions={
          <>
            <CtaLink href={`/${locale}/start`} variant="primary">{t("hero.cta", { name })}</CtaLink>
            <a href={`/${locale}/docs/payment-integrations`} className={SECONDARY_LINK}>{t("hero.docs")}</a>
          </>
        }
      />

      <section aria-labelledby="para-quem" className="mx-auto max-w-[1120px] px-6 pb-12 sm:px-10">
        <h2 id="para-quem" className="text-[22px] font-semibold tracking-[-0.02em] text-text">{t("who.title")}</h2>
        <p className="mt-3 max-w-[680px] text-[16px] leading-relaxed text-text-2">{t(`platforms.${id}.who`)}</p>
        {locale === BLOG_LOCALE && (
          <p className="mt-3 max-w-[680px] text-[15px] leading-relaxed text-text-2">
            <Inline text={`Leia no blog: [${related.label}](/${BLOG_LOCALE}${postPath(related.slug)}).`} />
          </p>
        )}
      </section>

      <section aria-labelledby="como" className="mx-auto grid max-w-[1120px] gap-12 px-6 py-12 sm:px-10 lg:grid-cols-2 lg:gap-16">
        <div>
          <h2 id="como" className="text-balance text-[clamp(28px,3.6vw,40px)] font-semibold leading-[1.04] tracking-[-0.035em] text-text">{t("how.title")}</h2>
          <ol className="mt-8 flex flex-col gap-5">
            {STEPS.map((step, index) => (
              <li key={step} className="flex items-start gap-3.5">
                <span aria-hidden className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border border-border-strong text-[12px] text-text-2">{index + 1}</span>
                <div>
                  <p className="text-[15.5px] font-medium text-text">{t(`how.steps.${step}.title`, { name })}</p>
                  <p className="mt-0.5 max-w-[460px] text-[14.5px] leading-snug text-text-2">{stepBodies[step]}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-text">{t("events.title")}</h2>
          <dl className="mt-6 grid gap-3">
            {EVENT_ROWS.map((row) => (
              <div key={row} className="flex flex-col gap-2 rounded-[18px] border border-white/[0.08] bg-[#101010] p-5">
                <dt className="text-[15.5px] font-semibold text-text">{t(`events.${row}`)}</dt>
                <dd className="text-[14px] leading-relaxed text-text-2">{rows[row]}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section aria-labelledby="perguntas" className="border-t border-border-soft px-6 py-16 sm:px-10">
        <div className="mx-auto max-w-[820px]">
          <h2 id="perguntas" className="text-[clamp(26px,3.4vw,36px)] font-semibold tracking-[-0.03em] text-text">{t("faq.title")}</h2>
          <dl className="mt-8 flex flex-col gap-6">
            {faq.map((entry) => (
              <div key={entry.id}>
                <dt className="text-[16.5px] font-semibold text-text">{entry.question}</dt>
                <dd className="mt-1.5 text-[15px] leading-relaxed text-text-2">{entry.answer}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section aria-labelledby="conectar" className="border-t border-border-soft px-6 py-16 sm:px-10">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-6">
          <div className="max-w-[620px]">
            <h2 id="conectar" className="text-[clamp(26px,3.4vw,36px)] font-semibold tracking-[-0.03em] text-text">{t("cta.title", { name })}</h2>
            <p className="mt-3 text-[16px] leading-relaxed text-text-2">{t("cta.body")}</p>
          </div>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <CtaLink href={`/${locale}/start`} variant="primary">{t("cta.start")}</CtaLink>
            <a href={`/${locale}/docs/payment-integrations`} className={SECONDARY_LINK}>{t("cta.docs")}</a>
            <a href={`/${locale}${INTEGRATIONS_PATH}`} className={SECONDARY_LINK}>{t("cta.back")}</a>
          </div>
        </div>
      </section>
    </MarketingShell>
  );
}
