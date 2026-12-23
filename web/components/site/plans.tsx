import Link from "next/link";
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

function PlanRows({ cycle }: { cycle: BillingCycle }) {
  const t = useTranslations("Site.plans");
  const plans = useTranslations("Pricing");
  const locale = useLocale();
  const nf = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US");
  return (
    <ul>
      {PLANS.map((plan) => {
        const name = plan.slug.charAt(0).toUpperCase() + plan.slug.slice(1);
        return (
          <li key={plan.slug} data-plan={plan.slug} className="grid items-center gap-x-8 gap-y-3 border-t border-border py-6 md:grid-cols-[1fr_1fr_1.2fr_auto]">
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-[24px] font-semibold tracking-[-0.02em]">{name}</h3>
              {plan.slug === HIGHLIGHTED && <span className="rounded-[4px] border border-accent/50 px-2 py-0.5 text-[12px] font-semibold text-accent">{plans("plans.equipe.badge")}</span>}
            </div>
            <p className="text-[16px] text-text-2">{plans("notesPerMonth", { count: nf.format(plan.credits) })}</p>
            <div>
              <p className="whitespace-nowrap text-[28px] font-semibold tracking-[-0.02em] tabular-nums">
                {brl(perMonthCents(plan, cycle))}
                <span className="ml-1 text-[15px] font-normal text-text-2">{plans("perMonth")}</span>
              </p>
              {cycle === "annual" && <p className="text-[14px] text-text-2">{plans("billedOnce", { total: brl(chargeTotalCents(plan, cycle)) })}</p>}
            </div>
            <Link href={SIGNUP_HREF} className={cn(plan.slug === HIGHLIGHTED ? BUTTON_GREEN : BUTTON_OUTLINE, "md:min-w-[190px]")}>{t("choose", { plan: name })}</Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Plans with a monthly and a yearly tab. Prices and quotas always come from the catalog. */
export function PlansSection() {
  const t = useTranslations("Site.plans");
  const locale = useLocale();
  return (
    <Section id="pricing" labelledBy="site-plans">
      <SectionIntro id="site-plans" title={t("title")} />
      <Tabs
        label={t("cycle")}
        className="mt-10"
        listClassName="w-full max-w-[440px]"
        items={[
          { id: "monthly", label: t("monthly"), content: <PlanRows cycle="monthly" /> },
          { id: "annual", label: t("annual", { percent: annualDiscount }), content: <PlanRows cycle="annual" /> },
        ]}
      />
      <div className="flex flex-col gap-2 border-t border-border pt-6 text-[16px] text-text-2">
        <p>{t("single", { price: brl(AVULSO_UNIT_CENTS), min: AVULSO_MIN_UNITS })}</p>
        <Link href={`/${locale}/pricing`} className="self-start font-semibold text-accent underline-offset-4 hover:underline">{t("find")}</Link>
      </div>
    </Section>
  );
}
