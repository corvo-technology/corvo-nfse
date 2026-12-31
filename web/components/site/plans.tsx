import Link from "next/link";
import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Section, SectionIntro } from "@/components/site/blocks";
import { Tabs } from "@/components/site/tabs";
import { BUTTON_GREEN, BUTTON_OUTLINE, SIGNUP_HREF } from "@/components/site/ui";
import { AVULSO_UNIT_CENTS, PLANS, PLAN_CYCLES, chargeTotalCents, perMonthCents, yearlySavingsCents, type BillingCycle } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { cn } from "@/lib/utils";

const HIGHLIGHTED = "equipe";
/** Every paid plan has the same features; only the number of notes changes. */
const FEATURES = ["companies", "email", "integrations", "api", "downloads"] as const;
/** Keeps "NF-e" in one piece on narrow screens. */
const nw = (chunks: ReactNode) => <span className="whitespace-nowrap">{chunks}</span>;
/** The yearly discount, read from the catalog. */
const annualDiscount = Math.round((1 - PLANS[0].annualMonthlyCents / PLANS[0].monthlyCents) * 100);
/** The yearly savings are whole reais for every plan, so they are shown without cents. */
const wholeBrl = (cents: number) => brl(cents).replace(/,00$/, "");

function PlanCards({ cycle }: { cycle: BillingCycle }) {
  const t = useTranslations("Site.plans");
  const plans = useTranslations("Pricing");
  const locale = useLocale();
  const nf = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US");
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {PLANS.map((plan) => {
        const name = plan.slug.charAt(0).toUpperCase() + plan.slug.slice(1);
        const highlighted = plan.slug === HIGHLIGHTED;
        return (
          <li key={plan.slug} data-plan={plan.slug} className={cn("flex min-w-0 flex-col rounded-[10px] border p-6", highlighted ? "border-[#2f7a61] bg-[#0f1f1a]" : "border-[#262626] bg-[#101010]")}>
            <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-2">
              <h3 className="text-[20px] font-semibold tracking-[-0.02em]">{name}</h3>
              {highlighted && <span className="whitespace-nowrap text-[13px] font-semibold text-accent">{plans("plans.equipe.badge")}</span>}
            </div>
            {/* Both cycles have the same lines, so the cards keep their height and the buttons line up. */}
            <p className="mt-3.5 min-h-6 text-[16px] text-text-2 tabular-nums">
              {cycle === "annual" && (
                <>
                  <span className="sr-only">{t("fullPrice")} </span>
                  <s>{brl(plan.monthlyCents)}</s>
                </>
              )}
            </p>
            <p className="whitespace-nowrap text-[34px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
              {brl(perMonthCents(plan, cycle))}
              <span className="ml-1 text-[15px] font-normal tracking-normal text-text-2">{plans("perMonth")}</span>
            </p>
            <p className={cn("mt-2.5 whitespace-nowrap text-[15px]", cycle === "annual" ? "font-semibold text-accent" : "text-text-2")}>
              {cycle === "annual" ? t("save", { amount: wholeBrl(yearlySavingsCents(plan)) }) : t("yearlyPrice", { price: brl(perMonthCents(plan, "annual")) })}
            </p>
            {/* Three lines on every card, so they keep the same height. */}
            <p className="mt-[18px] text-[17px] font-semibold">{plan.quota ? t("services", { count: nf.format(plan.quota.services) }) : t("unlimited")}</p>
            <p className="mt-1 text-[14.5px] text-text-2">{plan.quota ? t.rich("products", { count: nf.format(plan.quota.products), nw }) : t("unlimitedTypes")}</p>
            <p className="mt-0.5 text-[14.5px] text-text-2">{plan.quota ? t("monthly_line") : t("unlimitedPeriod")}</p>
            <Link href={SIGNUP_HREF} className={cn(highlighted ? BUTTON_GREEN : BUTTON_OUTLINE, "mt-[22px] w-full")}>{t("choose", { plan: name })}</Link>
            <p className="mt-2.5 whitespace-nowrap text-center text-[13.5px] text-text-2">
              {cycle === "annual" ? t("chargedYearly", { total: brl(chargeTotalCents(plan, cycle)) }) : t("chargedMonthly")}
            </p>
            <div className={cn("mt-4 border-t pt-5", highlighted ? "border-[#2f7a61]" : "border-[#262626]")}>
              <p className="text-[14.5px] font-semibold">{t("included")}</p>
              <ul className="mt-3 flex flex-col gap-2.5 text-[15px] leading-snug text-[#d6d6d6]">
                {FEATURES.map((feature) => (
                  <li key={feature} className="flex gap-2">
                    <Check aria-hidden className="mt-px size-[18px] shrink-0 text-accent" />
                    <span className="min-w-0">{t(`features.${feature}`)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Plans with a yearly and a monthly tab, in the order of `PLAN_CYCLES`. Prices and quotas always come from the catalog. */
export function PlansSection({ title, headingId = "site-plans", lead, footer, className }: { title?: string; headingId?: string; lead?: string; footer?: ReactNode; className?: string } = {}) {
  const t = useTranslations("Site.plans");
  const locale = useLocale();
  return (
    <Section id="pricing" labelledBy={headingId} className={className}>
      <Tabs
        label={t("cycle")}
        heading={<SectionIntro id={headingId} title={title ?? t("title")} lead={lead} />}
        listClassName="w-full max-w-[440px] lg:w-auto lg:shrink-0 [&>button]:flex-auto [&>button]:whitespace-nowrap"
        items={PLAN_CYCLES.map((cycle) => ({ id: cycle, label: t(cycle, { percent: annualDiscount }), content: <PlanCards cycle={cycle} /> }))}
      />
      <div className="mt-8 flex flex-col gap-2 border-t border-border pt-6 text-[16px] text-text-2">
        {footer ?? (
          <>
            <p>{t.rich("single", { price: brl(AVULSO_UNIT_CENTS), nw })}</p>
            <p className="text-[14px]"><Link href={`/${locale}/terms#section-s8a`} className="underline underline-offset-4 hover:text-text">{t("fairUse")}</Link></p>
            <Link href={`/${locale}/pricing`} className="self-start font-semibold text-accent underline-offset-4 hover:underline">{t("find")}</Link>
          </>
        )}
      </div>
    </Section>
  );
}
