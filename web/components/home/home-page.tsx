import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { HeroDemos } from "@/components/home/hero-demos";
import { SocialProof } from "@/components/home/social-proof";
import { BigLinks, GreenCta, PaperSection, Rows, Section, SectionIntro, Steps, TerminalWindow } from "@/components/site/blocks";
import { FaqSection } from "@/components/site/faq";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SiteHero } from "@/components/site/hero";
import { PlansSection } from "@/components/site/plans";
import { PlatformStrip } from "@/components/site/platform-strip";
import { SignupBar } from "@/components/site/signup-bar";
import { BUTTON_GREEN, BUTTON_INK, BUTTON_INK_OUTLINE, BUTTON_OUTLINE, SIGNUP_HREF } from "@/components/site/ui";
import { NoBreakTerms } from "@/lib/blog/inline";
import { FALLBACK_STARS } from "@/lib/github-stars";
import type { NfeStatus } from "@/lib/nfe-availability";
import { cn } from "@/lib/utils";

const STEPS = ["company", "connect", "sell"] as const;
const LEDGER = ["course", "consulting", "subscription", "mentoring"] as const;
const LEDGER_STATE = { course: "authorized", consulting: "authorized", subscription: "queued", mentoring: "pending" } as const;
const AFTER_SALE = ["refund", "taxId", "accountant", "companies"] as const;
const CHAT = ["pending", "cancel"] as const;
const CASES = [
  { key: "online", path: "/online-sales" },
  { key: "services", path: "/ai" },
  { key: "developers", path: "/developers" },
  { key: "accountants", path: "/accountants" },
] as const;

/** The note list of the dashboard, with sample data. */
function Ledger() {
  const t = useTranslations("Home.panel");
  return (
    <TerminalWindow title={t("window")} tag={t("tag")} className="mt-10">
      <ul>
        {LEDGER.map((row) => (
          <li key={row} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1 border-b border-border px-5 py-4 text-[15px] last:border-b-0 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.3fr)_0.8fr_0.7fr_100px] md:items-center">
            <span className="font-semibold"><NoBreakTerms text={t(`rows.${row}.service`)} /></span>
            <span className="whitespace-nowrap text-right tabular-nums md:order-4">{t(`rows.${row}.amount`)}</span>
            <span className="text-text-2 md:order-2"><NoBreakTerms text={t(`rows.${row}.customer`)} /></span>
            <span className="text-right text-text-2 md:order-3 md:text-left"><NoBreakTerms text={t(`rows.${row}.source`)} /></span>
            <span className={cn("col-span-2 md:order-5 md:col-span-1 md:text-right", LEDGER_STATE[row] === "authorized" ? "text-accent" : LEDGER_STATE[row] === "pending" ? "text-warn" : "text-text-2")}>
              {t(`status.${LEDGER_STATE[row]}`)}
            </span>
          </li>
        ))}
      </ul>
    </TerminalWindow>
  );
}

export function HomePage({ nfe, stars = FALLBACK_STARS }: { nfe?: NfeStatus; stars?: number }) {
  const t = useTranslations("Home");
  const locale = useLocale();

  return (
    <div className="site-ui min-h-screen bg-bg font-sans text-text">
      <SiteHeader />
      <main>
        <SiteHero
          title={
            <>
              {t("hero.titleFirst")} <br className="hidden md:block" />
              {t("hero.titleRest")}
            </>
          }
          lead={t("hero.lead")}
          actions={
            <>
              <Link href={SIGNUP_HREF} className={BUTTON_GREEN} data-signup-bar="after">{t("startFree")}</Link>
              <a href="#como-funciona" className={BUTTON_OUTLINE}>{t("hero.how")}</a>
            </>
          }
          note={t("hero.note")}
          aside={<HeroDemos />}
        />
        <PlatformStrip />

        <Section labelledBy="home-cases">
          <SectionIntro id="home-cases" title={t("cases.title")} />
          <div className="mt-10">
            <BigLinks mobileRows items={CASES.map(({ key, path }) => ({ key, href: `/${locale}${path}`, title: t(`cases.${key}.title`), body: t(`cases.${key}.body`), cta: t(`cases.${key}.cta`) }))} />
          </div>
        </Section>

        <Section id="como-funciona" labelledBy="home-steps" className="pt-0">
          <SectionIntro id="home-steps" title={t("steps.title")} />
          <div className="mt-10">
            <Steps items={STEPS.map((key) => ({ key, title: t(`steps.${key}.title`), body: t(`steps.${key}.body`) }))} />
          </div>
        </Section>

        <Section labelledBy="home-panel" className="pt-0">
          <SectionIntro id="home-panel" title={t("panel.title")} lead={t("panel.lead")} />
          <Ledger />
        </Section>

        <PaperSection labelledBy="home-after">
          <SectionIntro id="home-after" title={t("after.title")} tone="paper" />
          <Rows tone="paper" className="mt-10" items={AFTER_SALE.map((key) => ({ key, title: t(`after.${key}.title`), body: t(`after.${key}.body`) }))} />
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href={SIGNUP_HREF} className={BUTTON_INK}>{t("startFree")}</Link>
            <Link href={`/${locale}/integrations`} className={BUTTON_INK_OUTLINE}>{t("after.integrations")}</Link>
          </div>
        </PaperSection>

        <Section labelledBy="home-ai">
          <div className="grid items-center gap-12 min-[944px]:grid-cols-2">
            <SectionIntro id="home-ai" title={t("ai.title")} lead={t("ai.lead")}>
              <Link href={`/${locale}/ai`} className={BUTTON_OUTLINE}>{t("ai.cta")}</Link>
            </SectionIntro>
            <TerminalWindow title="Claude" tag={t("ai.tag")}>
              <div className="flex flex-col gap-3 px-5 py-6 text-[15px] leading-[1.5]">
                {CHAT.map((key) => (
                  <div key={key} className="flex flex-col gap-3 [&+&]:mt-3 [&+&]:border-t [&+&]:border-border [&+&]:pt-6">
                    <p className="ml-8 rounded-[8px] bg-white/[0.07] px-4 py-3"><span className="sr-only">{t("demos.you")}: </span><NoBreakTerms text={t(`ai.chat.${key}.ask`)} /></p>
                    <p className="mr-8 border-l-2 border-accent pl-3 text-text-2"><span className="sr-only">Claude: </span><NoBreakTerms text={t(`ai.chat.${key}.reply`)} /></p>
                  </div>
                ))}
              </div>
            </TerminalWindow>
          </div>
        </Section>

        <SocialProof stars={stars} />

        <PlansSection className="pt-0" />
        <FaqSection nfe={nfe} />
        <GreenCta title={t("closing.title")} lead={t("closing.lead")} cta={t("startFree")} />
      </main>
      <SiteFooter />
      <SignupBar note={t("bar.note")} cta={t("startFree")} href={SIGNUP_HREF} />
    </div>
  );
}
