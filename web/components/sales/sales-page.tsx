import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { GreenCta, InvoiceNote, PaperSection, Rows, Section, SectionIntro, TerminalWindow } from "@/components/site/blocks";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SiteHero } from "@/components/site/hero";
import { Tabs } from "@/components/site/tabs";
import { BUTTON_GREEN, BUTTON_OUTLINE, SIGNUP_HREF } from "@/components/site/ui";
import { NoBreakTerms } from "@/lib/blog/inline";
import { INTEGRATION_PLATFORMS, liveIntegration } from "@/lib/integrations-catalog";
import type { NfeStatus } from "@/lib/nfe-availability";
import { salesFaq } from "@/lib/sales-faq";
import { seoLocale } from "@/lib/seo";

/** Tab order. A platform only shows while the catalog marks it as live. */
const PLATFORMS = ["hotmart", "kiwify", "eduzz", "monetizze", "stripe", "asaas", "woovi", "abacatepay", "pushinpay", "pagarme", "mercadopago"] as const;
const FACTS = ["when", "quit", "know"] as const;
const MONTH = ["missing", "customer", "accountant"] as const;
const LINK = "text-[15px] text-accent underline-offset-4 hover:underline";

function SaleExample() {
  const t = useTranslations("SiteSales.hero");
  const note = useTranslations("Site.note");
  return (
    <div>
      <TerminalWindow title={t("window")} tag="Hotmart">
        <div className="px-5 pb-[64px] pt-5">
          <p className="text-[18px] font-semibold">{t("product")}</p>
          <p className="mt-1 text-[15px] text-text-2">{t("buyer")}</p>
          <p className="mt-3 text-[28px] font-semibold tracking-[-0.02em] tabular-nums">{t("amount")}</p>
        </div>
      </TerminalWindow>
      <InvoiceNote
        amount={t("amount")}
        service={t("product")}
        customer={t("customer")}
        text={{ kind: note("kind"), status: note("status"), serviceLabel: note("service"), customerLabel: note("customer"), sentLabel: note("sentLabel"), sent: note("sent") }}
      />
    </div>
  );
}

/** The example of the co-production split: paid, the partner's part, and what goes on the invoice. */
function ShareMath() {
  const t = useTranslations("SiteSales.share");
  return (
    <div className="min-w-0">
      <dl>
        {(["paid", "partner"] as const).map((key) => (
          <div key={key} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-ink/15 py-4">
            <dt className="text-[16px] text-ink-2">{t(key)}</dt>
            <dd className="whitespace-nowrap text-[22px] font-semibold tabular-nums">{t(`${key}Amount`)}</dd>
          </div>
        ))}
        <div className="rounded-[10px] bg-ink px-5 py-4 text-white">
          <dt className="text-[15px] font-semibold">{t("mine")}</dt>
          <dd className="mt-1 whitespace-nowrap text-[36px] font-semibold leading-tight tracking-[-0.03em] tabular-nums">{t("mineAmount")}</dd>
        </div>
      </dl>
      <p className="mt-3 text-[14px] text-ink-2">{t("note")}</p>
    </div>
  );
}

export function SalesPage({ nfe }: { nfe?: NfeStatus }) {
  const t = useTranslations("SiteSales");
  const locale = seoLocale(useLocale());
  const platforms = PLATFORMS.flatMap((id) => liveIntegration(id) ?? []);
  const soon = INTEGRATION_PLATFORMS.filter((platform) => platform.status === "soon").map((platform) => platform.name);

  return (
    <div className="site-ui min-h-screen bg-bg font-sans text-text">
      <SiteHeader />
      <main>
        <SiteHero
          title={t("hero.title")}
          lead={t("hero.lead")}
          actions={
            <>
              <Link href={SIGNUP_HREF} className={BUTTON_GREEN}>{t("hero.connect")}</Link>
              <a href="#plataformas" className={BUTTON_OUTLINE}>{t("hero.see")}</a>
            </>
          }
          note={t("hero.note")}
          aside={<SaleExample />}
        />

        <Section id="plataformas" labelledBy="sales-platforms" className="border-t border-border">
          <SectionIntro id="sales-platforms" title={t("platforms.title")} />
          <Tabs
            className="mt-10"
            label={t("platforms.tabs")}
            listClassName="flex-wrap [&>button]:basis-[30%] lg:[&>button]:basis-0"
            items={platforms.map(({ id, name }) => ({
              id,
              label: name,
              content: (
                <div className="pt-4">
                  <Rows items={FACTS.map((fact) => ({ key: fact, title: t(`platforms.labels.${fact}`), body: <p><NoBreakTerms text={t(`platforms.items.${id}.${fact}`)} /></p> }))} />
                  <Link href={`/${locale}/integrations/${id}`} className={LINK}>{t("platforms.more", { name })} <span aria-hidden>→</span></Link>
                </div>
              ),
            }))}
          />
          <div className="mt-10 flex flex-col items-start gap-2 border-t border-border pt-6 text-[15px] leading-[1.55] text-text-2">
            <p>
              <NoBreakTerms text={t("platforms.rule")} />{" "}
              {soon.length > 0 && t("platforms.soon", { names: new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(soon) })}
            </p>
            <Link href={`/${locale}/integrations`} className={`${LINK} font-semibold`}>{t("platforms.all")}</Link>
          </div>
        </Section>

        <PaperSection labelledBy="sales-share">
          <div className="grid items-center gap-12 min-[944px]:grid-cols-2">
            <SectionIntro id="sales-share" title={t("share.title")} lead={t("share.lead")} tone="paper" />
            <ShareMath />
          </div>
        </PaperSection>

        <Section labelledBy="sales-month">
          <SectionIntro id="sales-month" title={t("month.title")} />
          <Rows className="mt-10" items={MONTH.map((key) => ({ key, title: t(`month.${key}.title`), body: <p><NoBreakTerms text={t(`month.${key}.body`)} /></p> }))} />
        </Section>

        <Section id="faq" labelledBy="sales-faq" className="pt-0">
          <SectionIntro id="sales-faq" title={t("faq.title")} />
          <Rows className="mt-10" items={salesFaq(locale, nfe).map((entry) => ({ key: entry.id, title: entry.question, body: <p><NoBreakTerms text={entry.answer} /></p> }))} />
        </Section>

        <GreenCta title={t("closing.title")} lead={t("closing.lead")} cta={t("closing.cta")} />
      </main>
      <SiteFooter />
    </div>
  );
}
