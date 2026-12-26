import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CtaLink, MarketingShell, PageHero, PaperBand } from "@/components/marketing/blocks";
import { REPO_URL, SELF_HOSTING_URL } from "@/lib/repo";
import { SITE_NAME, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

const PATH = "/nfs-e";

/** The body of POST /v1/invoices for an NFS-e (no `type`), as in the quickstart. */
const REQUEST = `{
  "companyTaxId": "11222333000181",
  "amount": 100,
  "service": { "description": "Consultoria" }
}`;

/** Each step with the API detail it is about. */
const STEPS = [
  ["send", "POST /v1/invoices"],
  ["accepted", "202 · queued"],
  ["result", "GET /v1/invoices/:id"],
  ["retry", "Idempotency-Key"],
] as const;
const ROWS = ["standard", "city", "who", "issue", "cancel", "price"] as const;
const LINKS = [
  ["quickstart", "/docs"],
  ["invoices", "/docs/invoices"],
  ["async", "/docs/async-issuance"],
  ["certificates", "/docs/certificates"],
  ["municipalities", "/docs/municipalities"],
  ["mcp", "/docs/mcp"],
  ["pricing", "/pricing"],
  ["faq", "/faq"],
  ["nfe", "/nf-e"],
  ["nfce", "/nfc-e"],
] as const;

const H2 = "max-w-[760px] text-balance text-[clamp(28px,3.8vw,44px)] font-semibold leading-[1.06] tracking-[-0.035em]";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "NfsePage" });
  return pageMetadata({ locale, path: PATH, title: t("meta.title"), description: t("meta.description") });
}

export default async function NfsePage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "NfsePage" });

  return (
    <MarketingShell jsonLd={breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: t("crumb"), url: pageUrl(locale, PATH) }])}>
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
        note={<p className="max-w-[520px] text-[13.5px] leading-snug text-text-3">{t("hero.scope")}</p>}
        aside={
          <figure aria-label={t("code.label")} className="min-w-0 rounded-[18px] border border-white/[0.08] bg-[#101010] p-5 font-mono text-[12.5px] leading-[1.7] text-text shadow-[0_24px_50px_-26px_rgba(0,0,0,0.95)] sm:p-6">
            <p className="text-text-3">POST /v1/invoices</p>
            <pre className="mt-2 overflow-x-auto whitespace-pre text-text">{REQUEST}</pre>
            <div className="mt-4 flex flex-wrap gap-x-3 gap-y-1 border-t border-white/[0.06] pt-4">
              <span className="text-accent">202</span>
              <span className="text-text-2">{t("code.result")}</span>
            </div>
          </figure>
        }
      />

      <section aria-labelledby="como-funciona" className="border-y border-border-soft px-6 py-16 sm:px-10 sm:py-20">
        <div className="mx-auto max-w-[1120px]">
          <h2 id="como-funciona" className={`${H2} text-text`}>{t("how.title")}</h2>
          <ol className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(([key, code]) => (
              <li key={key} className="flex flex-col gap-2 rounded-[16px] border border-white/[0.08] bg-[#101010] p-5">
                <code className="break-words font-mono text-[11.5px] text-accent">{code}</code>
                <p className="text-[16px] font-semibold text-text">{t(`how.steps.${key}.title`)}</p>
                <p className="text-[14px] leading-snug text-text-2">{t(`how.steps.${key}.body`)}</p>
              </li>
            ))}
          </ol>
          <p className="mt-6 max-w-[760px] break-words text-[14px] leading-snug text-text-3">{t("how.hint")}</p>
        </div>
      </section>

      <PaperBand labelledBy="resumo">
        <div className="flex flex-col gap-8">
          <h2 id="resumo" className={`${H2} text-ink`}>{t("facts.title")}</h2>
          <div className="overflow-x-auto rounded-[18px] border border-ink/15 bg-white/40">
            <table className="w-full border-collapse text-left text-[15px]">
              <caption className="sr-only">{t("facts.caption")}</caption>
              <thead>
                <tr className="border-b border-ink/15 text-ink-2">
                  <th scope="col" className="px-5 py-4 font-medium">{t("facts.head.what")}</th>
                  <th scope="col" className="px-5 py-4 font-semibold text-ink">{t("facts.head.how")}</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row} className="border-b border-ink/10 last:border-0">
                    <th scope="row" className="px-5 py-4 align-top font-medium text-ink-2">{t(`facts.rows.${row}.label`)}</th>
                    <td className="break-words px-5 py-4 text-ink">
                      {row === "price" ? (
                        <Link href={`/${locale}/pricing`} className="underline underline-offset-4">{t(`facts.rows.${row}.value`)}</Link>
                      ) : (
                        t(`facts.rows.${row}.value`)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </PaperBand>

      <section aria-labelledby="leia" className="mx-auto max-w-[1120px] px-6 py-16 sm:px-10 sm:py-20">
        <h2 id="leia" className={`${H2} text-text`}>{t("links.title")}</h2>
        <ul className="mt-10 grid gap-3 sm:grid-cols-2">
          {LINKS.map(([key, path]) => (
            <li key={key}>
              <Link href={`/${locale}${path}`} className="block rounded-[12px] border border-white/[0.08] bg-[#101010] px-5 py-4 text-[15px] text-text-2 transition-colors hover:text-text">
                {t(`links.items.${key}`)}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="codigo-aberto" className="mx-auto flex max-w-[1120px] flex-col items-start gap-5 px-6 pb-16 sm:px-10 sm:pb-24">
        <h2 id="codigo-aberto" className={`${H2} text-text`}>{t("open.title")}</h2>
        <p className="max-w-[620px] text-[17px] leading-relaxed text-text-2">{t("open.body")}</p>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <CtaLink href={REPO_URL} variant="secondary">{t("open.repo")}</CtaLink>
          <CtaLink href={SELF_HOSTING_URL} variant="secondary">{t("open.guide")}</CtaLink>
        </div>
      </section>
    </MarketingShell>
  );
}
