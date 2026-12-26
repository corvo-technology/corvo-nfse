import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { BigLinks, GreenCta, PaperSection, Rows, Section, SectionIntro, TerminalWindow } from "@/components/site/blocks";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SiteHero } from "@/components/site/hero";
import { BUTTON_GREEN, BUTTON_INK, BUTTON_OUTLINE, LEAD, SIGNUP_HREF } from "@/components/site/ui";
import { NoBreakTerms } from "@/lib/blog/inline";
import { REFERRAL_PATH, rateMessageKey } from "@/lib/referral-pages";
import type { ReferralRules } from "@/lib/referral-rules";
import { cn } from "@/lib/utils";

export const OFFICE_STEPS = ["mode", "certificate", "batch", "issue"] as const;
export const OFFICE_FAQ = ["nfe", "expired", "visibility", "limit", "grant", "check", "unavailable", "batch", "regimes"] as const;

/** Sample companies, with the power of attorney status the dashboard can show. */
const COMPANIES = [
  { name: "Padaria Estrela", status: "ok", color: "text-accent" },
  { name: "Estúdio Lume", status: "ok", color: "text-accent" },
  { name: "Oficina Boa Vista", status: "problem", color: "text-warn" },
  { name: "Clara Design", status: "unknown", color: "text-text-2" },
] as const;

function Companies() {
  const t = useTranslations("SiteAccountants.companies");
  return (
    <TerminalWindow title={t("window")} tag={t("tag")}>
      <ul>
        {COMPANIES.map((company) => (
          <li key={company.name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-5 py-4 text-[15px] last:border-b-0">
            <span className="font-semibold">{company.name}</span>
            <span className={company.color}>{t(company.status)}</span>
          </li>
        ))}
      </ul>
    </TerminalWindow>
  );
}

/** `referral` are the rules in force, or null while there is no program. */
export function AccountantsPage({ referral }: { referral: ReferralRules | null }) {
  const t = useTranslations("SiteAccountants");
  const locale = useLocale();
  const column = "flex flex-col items-start gap-5 border-t border-ink/15 pt-8";
  const heading = "text-balance text-[clamp(28px,3.2vw,40px)] font-semibold leading-[1.08] tracking-[-0.03em]";
  const links = [
    { key: "office", href: `/${locale}/docs/office` },
    { key: "mcp", href: `/${locale}/docs/mcp` },
    { key: "llms", href: `/${locale}/docs/llms` },
    { key: "ai", href: `/${locale}/ai` },
  ];

  return (
    <div className="site-ui min-h-screen bg-bg font-sans text-text">
      <SiteHeader />
      <main>
        <SiteHero
          title={<NoBreakTerms text={t("hero.title")} />}
          lead={t("hero.lead")}
          actions={
            <>
              <Link href={SIGNUP_HREF} className={BUTTON_GREEN}>{t("hero.start")}</Link>
              <a href="#como" className={BUTTON_OUTLINE}>{t("hero.how")}</a>
            </>
          }
          note={t("hero.note")}
          aside={<Companies />}
        />

        <Section id="como" labelledBy="office-steps">
          <SectionIntro id="office-steps" title={t("steps.title")} />
          <Rows className="mt-10" items={OFFICE_STEPS.map((key) => ({ key, title: t(`steps.items.${key}.title`), body: <p><NoBreakTerms text={t(`steps.items.${key}.body`)} /></p> }))} />
        </Section>

        <PaperSection labelledBy="office-client">
          <div className={cn("grid gap-12", referral && "md:grid-cols-2 md:gap-x-10")}>
            <div className={column}>
              <h2 id="office-client" className={heading}><NoBreakTerms text={t("client.title")} /></h2>
              <p className={cn(LEAD, "max-w-[520px] text-ink-2")}><NoBreakTerms text={t("client.body")} /></p>
            </div>
            {referral && (
              <div className={column}>
                <h2 className={heading}>{t("referral.title")}</h2>
                <p className={cn(LEAD, "max-w-[520px] text-ink-2")}>
                  {t(`referral.${rateMessageKey(referral, "body")}`, { first: referral.firstPaymentPercent, recurring: referral.recurringPercent, months: referral.commissionMonths })}
                </p>
                <Link href={`/${locale}${REFERRAL_PATH}`} className={BUTTON_INK}>{t("referral.cta")}</Link>
              </div>
            )}
          </div>
        </PaperSection>

        <Section labelledBy="office-more">
          <SectionIntro id="office-more" title={t("more.title")} />
          <div className="mt-10">
            <BigLinks items={links.map(({ key, href }) => ({ key, href, title: t(`more.${key}.title`), body: t(`more.${key}.body`), cta: t(`more.${key}.cta`) }))} />
          </div>
        </Section>

        <Section id="perguntas" labelledBy="office-faq" className="pt-0">
          <SectionIntro id="office-faq" title={t("faq.title")} />
          <Rows className="mt-10" items={OFFICE_FAQ.map((key) => ({ key, title: t(`faq.items.${key}.q`), body: <p><NoBreakTerms text={t(`faq.items.${key}.a`)} /></p> }))} />
        </Section>

        <GreenCta title={t("closing.title")} lead={t("closing.lead")} cta={t("closing.cta")} />
      </main>
      <SiteFooter />
    </div>
  );
}
