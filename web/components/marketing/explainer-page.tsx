import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CardSection, CtaLink, MarketingShell, PageHero } from "@/components/marketing/blocks";
import { JsonLd } from "@/components/seo/json-ld";
import { SITE_NAME, pageUrl, seoLocale, type SeoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

/**
 * One layout for the two explainer landings (/ai and /accountants): hero with an example, who it is for,
 * steps, what it does and does not do, FAQ and links. The texts live in the page's message namespace;
 * the FAQPage, HowTo and BreadcrumbList JSON-LD are built from those same texts, so they say what the page says.
 */
export type ExplainerNamespace = "AiPage" | "AccountantsPage";
type Role = "user" | "assistant" | "tool" | "plain";

export interface ExplainerConfig {
  namespace: ExplainerNamespace;
  path: string;
  /** Ids of the items under steps.items, can.items, cannot.items and faq.items. */
  steps: readonly string[];
  can: readonly string[];
  cannot: readonly string[];
  faq: readonly string[];
  /** Example lines: the id under example.lines and how to show it. */
  example: readonly (readonly [string, Role])[];
  /** Links to the docs, the blog and the sibling page: id under links.items; `localized` adds the locale prefix to the href. */
  links: readonly { id: string; href: string; localized: boolean }[];
}

export type Translate = (key: string) => string;

export function explainerMetadataInput(t: Translate) {
  return { title: t("meta.title"), description: t("meta.description") };
}

export function explainerJsonLd(t: Translate, config: Pick<ExplainerConfig, "path" | "steps" | "faq">, locale: SeoLocale): Record<string, unknown>[] {
  const inLanguage = locale === "pt" ? "pt-BR" : "en";
  const url = pageUrl(locale, config.path);
  return [
    breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url }]),
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "@id": `${url}#faq`,
      url,
      inLanguage,
      mainEntity: config.faq.map((id) => ({
        "@type": "Question",
        name: t(`faq.items.${id}.q`),
        acceptedAnswer: { "@type": "Answer", text: t(`faq.items.${id}.a`) },
      })),
    },
    {
      "@context": "https://schema.org",
      "@type": "HowTo",
      name: t("steps.title"),
      description: t("meta.description"),
      inLanguage,
      url,
      step: config.steps.map((id, index) => ({
        "@type": "HowToStep",
        position: index + 1,
        name: t(`steps.items.${id}.title`),
        text: t(`steps.items.${id}.body`),
      })),
    },
  ];
}

const ROLE_STYLE: Record<Role, string> = {
  user: "text-text",
  assistant: "text-text-2",
  tool: "text-accent",
  plain: "text-text",
};

export async function ExplainerPage({ locale: rawLocale, config }: { locale: string; config: ExplainerConfig }) {
  const locale = seoLocale(rawLocale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: config.namespace });
  const tr = t as unknown as Translate;
  const sectionTitle = "max-w-[760px] text-balance text-[clamp(28px,3.8vw,44px)] font-semibold leading-[1.06] tracking-[-0.035em] text-text";
  const hasRoles = config.example.some(([, role]) => role !== "plain");

  return (
    <MarketingShell>
      <JsonLd data={explainerJsonLd(tr, config, locale)} />
      <PageHero
        eyebrow={t("hero.eyebrow")}
        title={t("hero.title")}
        lead={t("hero.lead")}
        actions={
          <>
            <CtaLink href={`/${locale}/start`} variant="primary">{t("hero.cta")}</CtaLink>
            <CtaLink href={`/${locale}${t("hero.docsPath")}`} variant="secondary">{t("hero.docs")}</CtaLink>
          </>
        }
        note={<p className="max-w-[520px] text-[13.5px] leading-snug text-text-3">{t("hero.note")}</p>}
        aside={
          <figure aria-label={t("example.label")} className="min-w-0 rounded-[18px] border border-white/[0.08] bg-[#101010] p-5 font-mono text-[12.5px] leading-[1.7] shadow-[0_24px_50px_-26px_rgba(0,0,0,0.95)] sm:p-6">
            <figcaption className="mb-3 text-text-3">{t("example.label")}</figcaption>
            <ol className="flex flex-col gap-2.5">
              {config.example.map(([id, role]) => (
                <li key={id} className={`min-w-0 break-words ${ROLE_STYLE[role]}`}>
                  {hasRoles && role !== "plain" ? <span className="mr-2 text-text-3">{t(`example.roles.${role}`)}</span> : null}
                  {t(`example.lines.${id}`)}
                </li>
              ))}
            </ol>
            <p className="mt-4 border-t border-white/[0.06] pt-4 text-text-3">{t("example.caption")}</p>
          </figure>
        }
      />

      <section aria-labelledby="para-quem" className="border-y border-border-soft px-6 py-16 sm:px-10 sm:py-20">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="para-quem" className={sectionTitle}>{t("who.title")}</h2>
          <p className="mt-6 max-w-[760px] text-[17px] leading-relaxed text-text-2">{t("who.body")}</p>
        </div>
      </section>

      <section aria-labelledby="como-funciona" className="px-6 py-16 sm:px-10 sm:py-20">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="como-funciona" className={sectionTitle}>{t("steps.title")}</h2>
          <ol className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {config.steps.map((id, index) => (
              <li key={id} className="flex flex-col gap-2 rounded-[16px] border border-white/[0.08] bg-[#101010] p-5">
                <span className="font-mono text-[12px] text-accent">{String(index + 1).padStart(2, "0")}</span>
                <p className="text-[16px] font-semibold text-text">{t(`steps.items.${id}.title`)}</p>
                <p className="text-[14px] leading-snug text-text-2">{t(`steps.items.${id}.body`)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <CardSection id="faz" title={t("can.title")} items={config.can.map((id) => ({ key: id, title: t(`can.items.${id}.title`), body: t(`can.items.${id}.body`) }))} />
      <CardSection id="limites" title={t("cannot.title")} items={config.cannot.map((id) => ({ key: id, title: t(`cannot.items.${id}.title`), body: t(`cannot.items.${id}.body`) }))} />

      <section aria-labelledby="perguntas" className="border-y border-border-soft px-6 py-16 sm:px-10 sm:py-20">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="perguntas" className={sectionTitle}>{t("faq.title")}</h2>
          <dl className="mt-10 grid gap-3.5 lg:grid-cols-2">
            {config.faq.map((id) => (
              <div key={id} className="rounded-[18px] border border-white/[0.08] bg-[#101010] p-6">
                <dt className="text-[17px] font-semibold tracking-[-0.01em] text-text">{t(`faq.items.${id}.q`)}</dt>
                <dd className="mt-2.5 text-[14.5px] leading-relaxed text-text-2">{t(`faq.items.${id}.a`)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section aria-labelledby="saiba-mais" className="mx-auto max-w-[1120px] px-6 py-16 sm:px-10 sm:py-20">
        <h2 id="saiba-mais" className={sectionTitle}>{t("links.title")}</h2>
        <ul className="mt-10 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {config.links.map((link) => (
            <li key={link.id}>
              <Link href={link.localized ? `/${locale}${link.href}` : link.href} className="flex h-full flex-col gap-2 rounded-[16px] border border-white/[0.08] bg-[#101010] p-5 transition-colors hover:border-white/[0.18]">
                <span className="text-[16px] font-semibold text-text">{t(`links.items.${link.id}.title`)}</span>
                <span className="text-[14px] leading-snug text-text-2">{t(`links.items.${link.id}.body`)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="comecar" className="border-t border-border-soft px-6 py-16 sm:px-10 sm:py-24">
        <div className="mx-auto flex max-w-[1120px] flex-col items-start gap-5">
          <h2 id="comecar" className={sectionTitle}>{t("cta.title")}</h2>
          <p className="max-w-[560px] text-[17px] leading-relaxed text-text-2">{t("cta.body")}</p>
          <CtaLink href={`/${locale}/start`} variant="primary">{t("hero.cta")}</CtaLink>
        </div>
      </section>
    </MarketingShell>
  );
}
