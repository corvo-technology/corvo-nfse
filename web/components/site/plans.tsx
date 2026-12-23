import Link from "next/link";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Section, SectionIntro } from "@/components/site/blocks";
import { Tabs } from "@/components/site/tabs";
import { BUTTON_GREEN, BUTTON_OUTLINE, SIGNUP_HREF } from "@/components/site/ui";
import { AVULSO_MIN_UNITS, AVULSO_UNIT_CENTS, PLANS, chargeTotalCents, perMonthCents, type BillingCycle } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { cn } from "@/lib/utils";

const HIGHLIGHTED = "equipe";
/** The yearly discount, read from the catalog. */
const annualDiscount = Math.round((1 - PLANS[0].annualMonthlyCents / PLANS[0].monthlyCents) * 100);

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
            <p className="mt-4 whitespace-nowrap text-[34px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
              {brl(perMonthCents(plan, cycle))}
              <span className="ml-1 text-[15px] font-normal tracking-normal text-text-2">{plans("perMonth")}</span>
            </p>
            <p className="mt-3 text-[16px] text-text-2">{plans("notesPerMonth", { count: nf.format(plan.credits) })}</p>
            {cycle === "annual" && <p className="mt-1 text-pretty text-[14px] text-text-2">{plans("billedOnce", { total: brl(chargeTotalCents(plan, cycle)) })}</p>}
            <div className="mt-auto pt-6">
              <Link href={SIGNUP_HREF} className={cn(highlighted ? BUTTON_GREEN : BUTTON_OUTLINE, "w-full")}>{t("choose", { plan: name })}</Link>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Plans with a monthly and a yearly tab. Prices and quotas always come from the catalog. */
export function PlansSection({ title, headingId = "site-plans", lead, footer }: { title?: string; headingId?: string; lead?: string; footer?: ReactNode } = {}) {
  const t = useTranslations("Site.plans");
  const locale = useLocale();
  return (
    <Section id="pricing" labelledBy={headingId}>
      <Tabs
        label={t("cycle")}
        heading={<SectionIntro id={headingId} title={title ?? t("title")} lead={lead} />}
        listClassName="w-full max-w-[440px] lg:shrink-0 lg:basis-[420px]"
        items={[
          { id: "monthly", label: t("monthly"), content: <PlanCards cycle="monthly" /> },
          { id: "annual", label: t("annual", { percent: annualDiscount }), content: <PlanCards cycle="annual" /> },
        ]}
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
