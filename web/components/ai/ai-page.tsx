import { useLocale, useTranslations } from "next-intl";
import { CopyButton } from "@/components/ai/copy-button";
import { BigLinks, GreenCta, PaperSection, Rows, Section, SectionIntro, TerminalWindow } from "@/components/site/blocks";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SiteHero } from "@/components/site/hero";
import { Tabs } from "@/components/site/tabs";
import { BUTTON_GREEN, BUTTON_OUTLINE } from "@/components/site/ui";
import { NoBreakTerms } from "@/lib/blog/inline";
import { MCP_SERVER_URL } from "@/lib/mcp-config";

export const AI_PROMPTS = { issue: ["a", "b", "c"], query: ["a", "b", "c"], calc: ["a", "b"], fix: ["a", "b"] } as const;
export const AI_CLIENTS = ["desktop", "code", "other"] as const;
export const AI_STEPS = ["s1", "s2", "s3"] as const;
export const AI_FAQ = ["alone", "price", "types", "companies", "assistants", "certificate", "more", "regimes", "code"] as const;
const CONTROL = ["confirm", "password", "test", "revoke"] as const;

export const CLAUDE_CODE_COMMAND = `claude mcp add --transport http corvo ${MCP_SERVER_URL}`;

/** The example conversation beside the title. */
function Chat() {
  const t = useTranslations("SiteAi.chat");
  const mine = "ml-8 rounded-[8px] bg-white/[0.07] px-4 py-3";
  const theirs = "mr-8 border-l-2 border-accent pl-3 text-text-2";
  return (
    <TerminalWindow title={t("window")} tag={t("tag")}>
      <div className="flex flex-col gap-3 px-5 py-6 text-[15px] leading-[1.5]">
        <p className={mine}><span className="sr-only">{t("you")}: </span><NoBreakTerms text={t("ask")} /></p>
        <p className={theirs}><span className="sr-only">Claude: </span><NoBreakTerms text={t("preview")} /></p>
        <p className={mine}><span className="sr-only">{t("you")}: </span>{t("yes")}</p>
        <p className={theirs}><span className="sr-only">Claude: </span><NoBreakTerms text={t("done")} /></p>
      </div>
    </TerminalWindow>
  );
}

/** Things to ask, in large sentences, one tab for each kind. */
function Prompts() {
  const t = useTranslations("SiteAi.prompts");
  return (
    <Tabs
      label={t("label")}
      heading={<SectionIntro id="ai-prompts" title={t("title")} />}
      listClassName="w-full max-w-[520px] flex-wrap lg:shrink-0 lg:basis-[460px]"
      items={(Object.keys(AI_PROMPTS) as (keyof typeof AI_PROMPTS)[]).map((group) => ({
        id: group,
        label: t(`${group}.tab`),
        content: (
          <ul>
            {AI_PROMPTS[group].map((key) => (
              <li key={key} className="text-balance border-t border-border py-7 text-[clamp(22px,3vw,36px)] font-semibold leading-[1.2] tracking-[-0.025em]">
                <NoBreakTerms text={t(`${group}.${key}`)} />
              </li>
            ))}
          </ul>
        ),
      }))}
    />
  );
}

/** How to connect each app, with the address or command to copy. */
function Connect() {
  const t = useTranslations("SiteAi.connect");
  return (
    <Tabs
      label={t("label")}
      heading={<SectionIntro id="ai-connect" title={t("title")} />}
      listClassName="w-full max-w-[520px] lg:shrink-0 lg:basis-[460px]"
      items={AI_CLIENTS.map((client) => {
        const command = client === "code";
        const value = command ? CLAUDE_CODE_COMMAND : MCP_SERVER_URL;
        return {
          id: client,
          label: t(`${client}.tab`),
          content: (
            <>
              <ol className="md:grid md:grid-cols-3 md:gap-x-10">
                {AI_STEPS.map((step, index) => (
                  <li key={step} className="grid grid-cols-[48px_minmax(0,1fr)] content-start items-baseline gap-x-5 gap-y-4 border-t border-border py-6 md:grid-cols-1">
                    <span aria-hidden className="text-[44px] font-semibold leading-none tracking-[-0.04em] text-accent">{index + 1}</span>
                    <p className="text-pretty text-[18px] leading-[1.45]">{t(`${client}.${step}`)}</p>
                  </li>
                ))}
              </ol>
              <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-border-strong bg-[#101010] p-3 pl-5">
                <code className="min-w-0 flex-1 basis-[220px] break-all font-mono text-[14px] leading-[1.6]">{value}</code>
                <CopyButton value={value} label={t(command ? "copyCommand" : "copyAddress")} copy={t("copy")} copied={t("copied")} />
              </div>
            </>
          ),
        };
      })}
    />
  );
}

export function AiPage() {
  const t = useTranslations("SiteAi");
  const locale = useLocale();
  const links = [
    { key: "mcp", href: `/${locale}/docs/mcp` },
    { key: "llms", href: `/${locale}/docs/llms` },
    // The blog exists in Portuguese only.
    { key: "blog", href: "/pt/blog/emitir-nota-fiscal-com-claude" },
    { key: "accountants", href: `/${locale}/accountants` },
  ];

  return (
    <div className="site-ui min-h-screen bg-bg font-sans text-text">
      <SiteHeader />
      <main>
        <SiteHero
          title={t("hero.title")}
          lead={t("hero.lead")}
          actions={
            <>
              <a href="#conectar" className={BUTTON_GREEN}>{t("hero.connect")}</a>
              <a href="#pedir" className={BUTTON_OUTLINE}>{t("hero.ask")}</a>
            </>
          }
          note={t("hero.note")}
          aside={<Chat />}
        />

        <Section id="pedir" labelledBy="ai-prompts">
          <Prompts />
        </Section>

        <PaperSection labelledBy="ai-control">
          <SectionIntro id="ai-control" title={t("control.title")} tone="paper" />
          <Rows tone="paper" className="mt-10" items={CONTROL.map((key) => ({ key, title: t(`control.${key}.title`), body: <p><NoBreakTerms text={t(`control.${key}.body`)} /></p> }))} />
        </PaperSection>

        <Section id="conectar" labelledBy="ai-connect">
          <Connect />
        </Section>

        <Section labelledBy="ai-more" className="pt-0">
          <SectionIntro id="ai-more" title={t("more.title")} />
          <div className="mt-10">
            <BigLinks items={links.map(({ key, href }) => ({ key, href, title: t(`more.${key}.title`), body: t(`more.${key}.body`), cta: t(`more.${key}.cta`) }))} />
          </div>
        </Section>

        <Section id="perguntas" labelledBy="ai-faq" className="pt-0">
          <SectionIntro id="ai-faq" title={t("faq.title")} />
          <Rows className="mt-10" items={AI_FAQ.map((key) => ({ key, title: t(`faq.items.${key}.q`), body: <p><NoBreakTerms text={t(`faq.items.${key}.a`)} /></p> }))} />
        </Section>

        <GreenCta title={t("closing.title")} lead={t("closing.lead")} cta={t("closing.cta")} href="#conectar" />
      </main>
      <SiteFooter />
    </div>
  );
}
