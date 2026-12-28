import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ImplementationForm, type ImplementationFormText } from "@/components/implementation/implementation-form";
import { GreenCta, PaperSection, Rows, Section, SectionIntro } from "@/components/site/blocks";
import { FaqList } from "@/components/site/faq";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { CONTAINER } from "@/components/site/ui";
import { NoBreakTerms } from "@/lib/blog/inline";
import { IMPLEMENTATION_FAQ } from "@/lib/implementation";
import { cn } from "@/lib/utils";

const BULLETS = ["once", "data", "limits"] as const;
const INCLUDED = ["install", "setup", "training"] as const;
const STEPS = ["talk", "proposal", "install", "start"] as const;
const ROWS = ["payment", "volume", "data", "care", "start"] as const;
const YOURS = ["server", "certificate", "services"] as const;
const CELL = "border-b border-border px-2.5 py-4 text-left align-top text-[14px] leading-[1.45] hyphens-auto md:px-5 md:text-[16.5px]";

export function ImplementationPage({ siteKey }: { siteKey: string | null }) {
  const t = useTranslations("SiteImplementation");
  const locale = useLocale();
  const columns = [
    { key: "topic", width: "w-[30%]" },
    { key: "self", width: "w-[36%]" },
    { key: "cloud", width: "w-[34%]" },
  ];

  return (
    <div className="site-ui min-h-screen bg-bg font-sans text-text">
      <SiteHeader />
      <main>
        <section aria-labelledby="implementation-title" className="px-5 pb-[72px] pt-9 sm:px-6 lg:pb-28 lg:pt-[72px]">
          <div className={cn(CONTAINER, "grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.86fr)] lg:gap-[72px]")}>
            <div className="flex min-w-0 flex-col gap-6 lg:pt-7">
              <h1 id="implementation-title" className="text-balance text-[clamp(42px,5.4vw,68px)] font-semibold leading-[1.02] tracking-[-0.04em]"><NoBreakTerms text={t("hero.title")} /></h1>
              <p className="max-w-[500px] text-[20px] leading-normal text-[#cfcfcf]"><NoBreakTerms text={t("hero.lead")} /></p>
              <ul className="mt-1.5 flex flex-col gap-3">
                {BULLETS.map((key) => (
                  <li key={key} className="flex gap-3 text-[17px] leading-normal">
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" className="mt-[3px] flex-none text-accent">
                      <path d="M4 10.5l4 4 8-9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span><NoBreakTerms text={t(`hero.bullets.${key}`)} /></span>
                  </li>
                ))}
              </ul>
            </div>
            <div id="proposta" className="min-w-0 scroll-mt-24 rounded-[12px] border border-[#2f2f2f] bg-[#101010] px-[18px] py-5 sm:p-[30px]">
              <ImplementationForm locale={locale} siteKey={siteKey} text={t.raw("form") as ImplementationFormText} />
            </div>
          </div>
        </section>

        <PaperSection labelledBy="implementation-included">
          <SectionIntro id="implementation-included" title={t("included.title")} tone="paper" />
          <Rows tone="paper" className="mt-9 [&>div]:md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" items={INCLUDED.map((key) => ({ key, title: t(`included.items.${key}.title`), body: <p className="max-w-[560px]"><NoBreakTerms text={t(`included.items.${key}.body`)} /></p> }))} />
        </PaperSection>

        <Section labelledBy="implementation-steps">
          <SectionIntro id="implementation-steps" title={t("steps.title")} />
          <ol className="mt-9 grid gap-6 md:grid-cols-4 md:gap-8">
            {STEPS.map((key, index) => (
              <li key={key} className={cn("border-t-2 pt-[18px]", index === 0 ? "border-t-accent" : "border-t-[#3a3a3a]")}>
                <span className="text-[15px] tabular-nums text-[#a8a8a8]">{t("steps.label", { number: index + 1 })}</span>
                <h3 className="mt-1.5 text-[21px] font-semibold leading-tight tracking-[-0.012em]">{t(`steps.items.${key}.title`)}</h3>
                <p className="mt-2 text-[16px] leading-[1.55] text-[#a8a8a8]"><NoBreakTerms text={t(`steps.items.${key}.body`)} /></p>
              </li>
            ))}
          </ol>
        </Section>

        <Section labelledBy="implementation-compare" className="pt-0">
          <SectionIntro id="implementation-compare" title={t("compare.title")} />
          <div className="mt-8 overflow-x-auto rounded-[12px] border border-border">
            <table aria-labelledby="implementation-compare" className="w-full table-fixed border-separate border-spacing-0 [&_tbody_tr:last-child>*]:border-b-0">
              <thead>
                <tr>
                  {columns.map(({ key, width }) => (
                    <th key={key} scope="col" className={cn(CELL, width, "border-b-[#3a3a3a]! align-bottom font-semibold md:text-[17px]")}>{t(`compare.columns.${key}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row}>
                    <th scope="row" className={cn(CELL, "font-semibold")}>{t(`compare.rows.${row}.label`)}</th>
                    <td className={cn(CELL, "text-[#cfcfcf]")}><NoBreakTerms text={t(`compare.rows.${row}.self`)} /></td>
                    <td className={cn(CELL, "text-[#cfcfcf]")}><NoBreakTerms text={t(`compare.rows.${row}.cloud`)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-8 text-[16.5px] text-[#a8a8a8]">
            {t("compare.plans")}{" "}
            <Link href={`/${locale}/pricing`} className="font-semibold text-accent underline-offset-4 hover:underline">{t("compare.plansLink")}</Link>
          </p>
        </Section>

        <Section labelledBy="implementation-yours" className="pt-0">
          <div className="grid items-start gap-11 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)] lg:gap-16">
            <SectionIntro id="implementation-yours" title={t("yours.title")} />
            <Rows className="[&>div]:md:grid-cols-2" items={YOURS.map((key) => ({ key, title: t(`yours.items.${key}.title`), body: <p><NoBreakTerms text={t(`yours.items.${key}.body`)} /></p> }))} />
          </div>
        </Section>

        <Section id="faq" labelledBy="implementation-faq" className="pt-0">
          <SectionIntro id="implementation-faq" title={t("faq.title")} />
          <FaqList items={IMPLEMENTATION_FAQ.map((key) => ({ key, title: t(`faq.items.${key}.q`), body: <p><NoBreakTerms text={t(`faq.items.${key}.a`)} /></p> }))} />
        </Section>

        <GreenCta title={t("closing.title")} lead={t("closing.lead")} cta={t("closing.cta")} href="#proposta" actionAtEnd />
      </main>
      <SiteFooter />
    </div>
  );
}
