import type { Metadata } from "next";
import Link from "next/link";
import { setRequestLocale } from "next-intl/server";
import { MarketingShell } from "@/components/marketing/blocks";
import { JsonLd } from "@/components/seo/json-ld";
import { ABOUT_PATH, ABOUT_UPDATED_AT, aboutCopy, aboutFacts, aboutJsonLd, type AboutValue } from "@/lib/about";
import { LLMS_PATHS } from "@/lib/llms";
import { AVULSO_MIN_UNITS, AVULSO_UNIT_CENTS, PLANS, chargeTotalCents, perMonthCents } from "@/lib/plans-catalog";
import { PRICING_PATH, brl } from "@/lib/pricing-page";
import { SITE_NAME, SITE_URL, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";
import { breadcrumbList } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

/** The NF-e/NFC-e line depends on NFE_PRODUCTION_ENABLED, read at runtime: look again every minute. */
export const revalidate = 60;

const RELATED = [
  { path: "/faq", pt: "Perguntas frequentes", en: "FAQ" },
  { path: PRICING_PATH, pt: "Preços", en: "Pricing" },
  { path: "/docs", pt: "Documentação", en: "Documentation" },
  { path: "/api-docs", pt: "Referência da API", en: "API reference" },
  { path: "/ai", pt: "Nota fiscal com IA (MCP)", en: "Invoices with AI (MCP)" },
  { path: "/nf-e", pt: "NF-e", en: "NF-e" },
  { path: "/nfc-e", pt: "NFC-e", en: "NFC-e" },
];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const copy = aboutCopy(locale);
  return pageMetadata({ locale, path: ABOUT_PATH, title: copy.metaTitle, absoluteTitle: true, description: copy.metaDescription });
}

const linkClass = "text-accent underline-offset-4 hover:underline break-words";
const sectionTitle = "mb-6 text-[clamp(24px,3vw,34px)] font-semibold leading-[1.1] tracking-[-0.03em] text-text";
const tableBox = "overflow-x-auto rounded-[18px] border border-white/[0.08] bg-[#101010]";
const cell = "px-5 py-4 align-top";

function Value({ value }: { value: AboutValue }) {
  if (!value.href) return <>{value.text}</>;
  return (
    <a href={value.href} className={linkClass}>
      {value.text}
    </a>
  );
}

/** Text and tables only, all of it in the server HTML. */
export default async function AboutPage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const copy = aboutCopy(locale);
  const llmsUrl = LLMS_PATHS[locale].index;

  return (
    <MarketingShell>
      <JsonLd data={[breadcrumbList([{ name: SITE_NAME, url: pageUrl(locale) }, { name: copy.crumb, url: pageUrl(locale, ABOUT_PATH) }]), aboutJsonLd(locale)]} />
      <div className="mx-auto flex max-w-[960px] flex-col gap-14 px-6 py-14 sm:px-10 sm:py-20">
        <header>
          <h1 className="mb-6 text-balance text-[clamp(34px,5vw,56px)] font-semibold leading-[1.02] tracking-[-0.04em] text-text">{copy.title}</h1>
          <p className="max-w-[760px] text-pretty text-[18px] leading-[1.55] text-text-2">{copy.lead}</p>
          <p className="mt-4 text-[13.5px] text-text-3">
            {copy.updated} <time dateTime={ABOUT_UPDATED_AT}>{copy.updatedDate}</time>
          </p>
        </header>

        <section aria-labelledby="fatos">
          <h2 id="fatos" className={sectionTitle}>{copy.facts.title}</h2>
          <div className={tableBox}>
            <table className="w-full border-collapse text-left text-[14.5px] leading-relaxed">
              <thead className="sr-only">
                <tr>
                  <th scope="col">{copy.facts.topic}</th>
                  <th scope="col">{copy.facts.fact}</th>
                </tr>
              </thead>
              <tbody>
                {aboutFacts(locale).map((fact) => (
                  <tr key={fact.id} className="border-b border-white/[0.06] last:border-0">
                    <th scope="row" className={`${cell} w-[30%] font-medium text-text`}>{fact.label}</th>
                    <td className={`${cell} text-text-2`}>
                      <ul className="flex flex-col gap-1">
                        {fact.values.map((value) => (
                          <li key={value.text}>
                            <Value value={value} />
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="precos">
          <h2 id="precos" className={sectionTitle}>{copy.prices.title}</h2>
          <div className={tableBox}>
            <table className="w-full min-w-[640px] border-collapse text-left text-[14.5px]">
              <thead>
                <tr className="border-b border-white/[0.08] text-text">
                  {[copy.prices.plan, copy.prices.notes, copy.prices.monthly, copy.prices.annualMonthly, copy.prices.annualTotal].map((head) => (
                    <th key={head} scope="col" className={`${cell} font-semibold`}>{head}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-text-2">
                {PLANS.map((plan) => (
                  <tr key={plan.slug} className="border-b border-white/[0.06]">
                    <th scope="row" className={`${cell} font-medium capitalize text-text`}>{plan.slug}</th>
                    <td className={cell}>{new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US").format(plan.credits)}</td>
                    <td className={cell}>{brl(perMonthCents(plan, "monthly"))}</td>
                    <td className={cell}>{brl(perMonthCents(plan, "annual"))}</td>
                    <td className={cell}>{brl(chargeTotalCents(plan, "annual"))}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row" className={`${cell} font-medium text-text`}>{copy.prices.single}</th>
                  <td colSpan={4} className={cell}>{copy.prices.singleNote(brl(AVULSO_UNIT_CENTS), AVULSO_MIN_UNITS)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-[14.5px] leading-relaxed text-text-2">
            {copy.prices.free}{" "}
            <Link href={`/${locale}${PRICING_PATH}`} className={linkClass}>{copy.prices.link}</Link>
          </p>
        </section>

        <nav aria-labelledby="relacionadas">
          <h2 id="relacionadas" className={sectionTitle}>{copy.links.title}</h2>
          <ul className="flex flex-wrap gap-x-6 gap-y-3 text-[15px]">
            {RELATED.map((item) => (
              <li key={item.path}>
                <Link href={`/${locale}${item.path}`} className={linkClass}>{item[locale]}</Link>
              </li>
            ))}
            <li>
              <a href={llmsUrl.slice(SITE_URL.length)} className={linkClass}>llms.txt</a>
            </li>
          </ul>
        </nav>
      </div>
    </MarketingShell>
  );
}
