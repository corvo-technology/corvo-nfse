import Link from "next/link";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { GreenCta, PaperSection, Rows, Section, SectionIntro, TerminalWindow } from "@/components/site/blocks";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SiteHero } from "@/components/site/hero";
import { Tabs } from "@/components/site/tabs";
import { BUTTON_GREEN, BUTTON_OUTLINE, SIGNUP_HREF } from "@/components/site/ui";
import { NoBreakTerms } from "@/lib/blog/inline";
import type { NfeStatus } from "@/lib/nfe-availability";
import { PLANS } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { REPO_URL } from "@/lib/repo";
import { SDKS } from "@/lib/sdks";
import { cn } from "@/lib/utils";

/** The languages of the hero; install line and code come from lib/sdks.ts, the same the docs show. */
const HERO_SDKS = ["node", "python", "go", "php"] as const;
const SOLVED = ["duplicate", "webhook", "errors", "certificates", "taxes"] as const;
const PATH_STEPS = ["send", "queue", "authorized", "webhook"] as const;
const START_STEPS = ["key", "company", "issue", "live"] as const;
export const MCP_COMMAND = "claude mcp add --transport http corvo https://api.corvo.tech/mcp";
const LINK = "text-[15px] text-accent underline-offset-4 hover:underline";

function SdkExamples() {
  const t = useTranslations("SiteDevelopers.hero");
  const sdks = HERO_SDKS.flatMap((id) => SDKS.find((sdk) => sdk.id === id) ?? []);
  return (
    <Tabs
      label={t("tabs")}
      items={sdks.map((sdk) => {
        const name = sdk.name.split(" / ")[0];
        return {
          id: sdk.id,
          label: name,
          content: (
            <TerminalWindow title={sdk.install} tag={name} wrapTitle className="h-full">
              <pre tabIndex={0} className="overflow-x-auto px-5 py-4 font-mono text-[12.5px] leading-[1.6] text-text-2">
                <code>{sdk.snippet}</code>
              </pre>
            </TerminalWindow>
          ),
        };
      })}
    />
  );
}

/** Numbered items in four columns on wide screens, two on medium ones. */
function FourSteps({ items }: { items: { key: string; title: string; body?: string }[] }) {
  return (
    <ol className="mt-10 grid gap-x-10 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item, index) => (
        <li key={item.key} className="flex min-w-0 flex-col gap-3 border-t border-border py-6">
          <span aria-hidden className="text-[44px] font-semibold leading-none tracking-[-0.04em] text-accent">{index + 1}</span>
          <h3 className="text-balance text-[18px] font-semibold leading-snug [overflow-wrap:anywhere]"><NoBreakTerms text={item.title} /></h3>
          {item.body && <p className="text-pretty text-[16px] leading-[1.55] text-text-2"><NoBreakTerms text={item.body} /></p>}
        </li>
      ))}
    </ol>
  );
}

function HostOption({ title, lead, body, action }: { title: string; lead?: string; body: string; action: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-3 border-t border-border py-8">
      <h3 className="text-[clamp(24px,2.6vw,32px)] font-semibold leading-tight tracking-[-0.025em]">{title}</h3>
      {lead && <p className="text-[18px] font-semibold text-accent">{lead}</p>}
      <p className="max-w-[440px] text-pretty text-[16px] leading-[1.55] text-text-2"><NoBreakTerms text={body} /></p>
      <div className="mt-auto pt-3">{action}</div>
    </div>
  );
}

export function DevelopersPage({ nfe }: { nfe?: NfeStatus }) {
  const t = useTranslations("SiteDevelopers");
  const locale = useLocale();
  const cheapestPlan = brl(Math.min(...PLANS.map((plan) => plan.monthlyCents)));

  return (
    <div className="site-ui min-h-screen bg-bg font-sans text-text">
      <SiteHeader />
      <main>
        <SiteHero
          crow={false}
          title={t("hero.title")}
          lead={nfe === "test" ? `${t("hero.lead")} ${t("hero.leadTest")}` : t("hero.lead")}
          actions={
            <>
              <Link href={SIGNUP_HREF} className={BUTTON_GREEN}>{t("hero.key")}</Link>
              <Link href={`/${locale}/docs`} className={BUTTON_OUTLINE}>{t("hero.docs")}</Link>
            </>
          }
          aside={<SdkExamples />}
        />

        <div className="border-y border-border px-6 py-8">
          <div className="mx-auto flex w-full max-w-[1120px] flex-wrap items-center justify-between gap-x-8 gap-y-3">
            <p className="text-pretty text-[18px] font-semibold"><NoBreakTerms text={t("more")} /></p>
            <p className="flex flex-wrap gap-x-5 gap-y-2">
              <Link href={`/${locale}/docs/sdks`} className={LINK}>{t("moreSdks")}</Link>
              <Link href={`/${locale}/api-docs`} className={LINK}>{t("moreApi")}</Link>
            </p>
          </div>
        </div>

        <PaperSection labelledBy="dev-solved">
          <SectionIntro id="dev-solved" title={t("solved.title")} tone="paper" />
          <Rows tone="paper" className="mt-10" items={SOLVED.map((key) => ({ key, title: t(`solved.${key}.title`), body: <p><NoBreakTerms text={t(`solved.${key}.body`)} /></p> }))} />
        </PaperSection>

        <Section labelledBy="dev-path">
          <SectionIntro id="dev-path" title={t("path.title")} />
          <FourSteps items={PATH_STEPS.map((key) => ({ key, title: t(`path.${key}.title`), body: t(`path.${key}.body`) }))} />
        </Section>

        <Section labelledBy="dev-agent" className="pt-0">
          <div className="grid items-center gap-12 min-[944px]:grid-cols-2">
            <SectionIntro id="dev-agent" title={t("agent.title")} lead={t("agent.lead")}>
              <Link href={`/${locale}/ai`} className={BUTTON_OUTLINE}>{t("agent.cta")}</Link>
            </SectionIntro>
            <TerminalWindow title={t("agent.window")} tag="MCP">
              <pre className="whitespace-pre-wrap break-words px-5 py-6 font-mono text-[13px] leading-[1.7] text-text-2">
                <code>{MCP_COMMAND}</code>
              </pre>
            </TerminalWindow>
          </div>
        </Section>

        <Section labelledBy="dev-host" className="pt-0">
          <SectionIntro id="dev-host" title={t("host.title")} />
          <div className="mt-10 grid gap-x-10 md:grid-cols-2">
            <HostOption
              title={t("host.cloud.title")}
              lead={t("host.cloud.price", { price: cheapestPlan })}
              body={t("host.cloud.body")}
              action={<Link href={SIGNUP_HREF} className={BUTTON_GREEN}>{t("host.cloud.cta")}</Link>}
            />
            <HostOption
              title={t("host.self.title")}
              body={t("host.self.body")}
              action={<a href={REPO_URL} target="_blank" rel="noopener noreferrer" className={cn(BUTTON_OUTLINE)}>{t("host.self.cta")}</a>}
            />
          </div>
        </Section>

        <Section labelledBy="dev-start" className="pt-0">
          <SectionIntro id="dev-start" title={t("start.title")} />
          <FourSteps items={START_STEPS.map((key) => ({ key, title: t(`start.${key}`) }))} />
        </Section>

        <GreenCta title={t("closing.title")} lead={t("closing.lead")} cta={t("closing.cta")} />
      </main>
      <SiteFooter />
    </div>
  );
}
