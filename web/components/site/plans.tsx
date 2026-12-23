import Link from "next/link";
import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Section, SectionIntro } from "@/components/site/blocks";
import { Tabs } from "@/components/site/tabs";
import { BUTTON_GREEN, BUTTON_OUTLINE, SIGNUP_HREF } from "@/components/site/ui";
import { AVULSO_MIN_UNITS, AVULSO_UNIT_CENTS, PLANS, PLAN_CYCLES, chargeTotalCents, perMonthCents, perNoteCents, yearlySavingsCents, type BillingCycle } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { cn } from "@/lib/utils";

const HIGHLIGHTED = "equipe";
/** Every paid plan has the same features; only the number of notes changes. */
const FEATURES = ["types", "companies", "email", "integrations", "api", "downloads"] as const;
/** The yearly discount, read from the catalog. */
const annualDiscount = Math.round((1 - PLANS[0].annualMonthlyCents / PLANS[0].monthlyCents) * 100);

function PlanCards({ cycle }: { cycle: BillingCycle }) {
  const t = useTranslations("Site.plans");
  const plans = useTranslations("Pricing");
  const locale = useLocale();
  const nf = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US");
  return (
    // Both tab panels share one grid cell: `h-full` lets the shorter monthly cards fill the yearly height.
    <ul className="grid h-full gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {PLANS.map((plan) => {
        const name = plan.slug.charAt(0).toUpperCase() + plan.slug.slice(1);
        const highlighted = plan.slug === HIGHLIGHTED;
        return (
          <li key={plan.slug} data-plan={plan.slug} className={cn("flex min-w-0 flex-col rounded-[10px] border p-6", highlighted ? "border-[#2f7a61] bg-[#0f1f1a]" : "border-[#262626] bg-[#101010]")}>
            <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-2">
              <h3 className="text-[20px] font-semibold tracking-[-0.02em]">{name}</h3>
              {highlighted && <span className="whitespace-nowrap text-[13px] font-semibold text-accent">{plans("plans.equipe.badge")}</span>}
            </div>
            {/* In the yearly cycle the block grows, so wrapped lines do not push one button below the others. */}
            <div className={cn("mt-4", cycle === "annual" && "flex-1")}>
              {cycle === "annual" && (
                <p className="mb-1.5 text-[15px] leading-none text-text-2 tabular-nums">
                  <span className="sr-only">{t("fullPrice")} </span>
                  <s>{brl(plan.monthlyCents)}</s>
                </p>
              )}
              <p className="whitespace-nowrap text-[34px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
                {brl(perMonthCents(plan, cycle))}
                <span className="ml-1 text-[15px] font-normal tracking-normal text-text-2">{plans("perMonth")}</span>
              </p>
              <p className="mt-3 text-[16px] text-text-2">{plans("notesPerMonth", { count: nf.format(plan.credits) })}</p>
              <p className="mt-1 text-[14px] text-text-2">{t("perNote", { price: brl(perNoteCents(plan, cycle)) })}</p>
              {cycle === "annual" && (
                <>
                  <p className="mt-3 text-pretty text-[14px] text-text-2">{plans("billedOnce", { total: brl(chargeTotalCents(plan, cycle)) })}</p>
                  <p className="mt-1 text-pretty text-[14px] font-semibold text-accent">{t("save", { amount: brl(yearlySavingsCents(plan)) })}</p>
                </>
              )}
            </div>
            <Link href={SIGNUP_HREF} className={cn(highlighted ? BUTTON_GREEN : BUTTON_OUTLINE, "mt-6 w-full")}>{t("choose", { plan: name })}</Link>
            <div className={cn("mt-6 border-t pt-5", highlighted ? "border-[#2f7a61]" : "border-[#262626]")}>
              <p className="text-[14px] font-semibold">{t("included")}</p>
              <ul className="mt-3 flex flex-col gap-2.5 text-[14px] leading-snug text-text-2">
                {FEATURES.map((feature) => (
                  <li key={feature} className="flex gap-2">
                    <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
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
export function PlansSection({ title, headingId = "site-plans", lead, footer }: { title?: string; headingId?: string; lead?: string; footer?: ReactNode } = {}) {
  const t = useTranslations("Site.plans");
  const locale = useLocale();
  return (
    <Section id="pricing" labelledBy={headingId}>
      <Tabs
        label={t("cycle")}
        heading={<SectionIntro id={headingId} title={title ?? t("title")} lead={lead} />}
        listClassName="w-full max-w-[440px] lg:shrink-0 lg:basis-[420px]"
        items={PLAN_CYCLES.map((cycle) => ({ id: cycle, label: t(cycle, { percent: annualDiscount }), content: <PlanCards cycle={cycle} /> }))}
      />
      <div className="mt-8 flex flex-col gap-2 border-t border-border pt-6 text-[16px] text-text-2">
        {footer ?? (
          <>
            <p>{t("single", { price: brl(AVULSO_UNIT_CENTS), min: AVULSO_MIN_UNITS })}</p>
            <Link href={`/${locale}/pricing`} className="self-start font-semibold text-accent underline-offset-4 hover:underline">{t("find")}</Link>
          </>
        )}
      </div>
    </Section>
  );
}
