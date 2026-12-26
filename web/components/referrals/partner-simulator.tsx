"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { TabStateProvider, Tabs } from "@/components/site/tabs";
import { PLANS } from "@/lib/plans-catalog";
import { isFlatRate, referralExample } from "@/lib/referral-pages";
import { formatBrl } from "@/lib/referrals";

export const SIMULATOR_PEOPLE = { min: 1, max: 30, initial: 5 };

type Rules = { firstPaymentPercent: number; recurringPercent: number; commissionMonths: number };

/** How much the referrals of one monthly plan would earn in a year, on paper. */
export function PartnerSimulator({ rules }: { rules: Rules }) {
  const t = useTranslations("SitePartners.simulator");
  const locale = useLocale();
  const [people, setPeople] = useState(SIMULATOR_PEOPLE.initial);
  const label = t("people", { count: people });

  return (
    <div className="min-w-0 rounded-[10px] bg-paper p-5 text-ink shadow-[0_24px_48px_-24px_rgba(0,0,0,0.9)] sm:p-7">
      <h2 className="sr-only">{t("title")}</h2>
      <p className="text-[18px] font-semibold" aria-hidden>{label}</p>
      <input
        type="range"
        min={SIMULATOR_PEOPLE.min}
        max={SIMULATOR_PEOPLE.max}
        step={1}
        value={people}
        onChange={(event) => setPeople(Number(event.target.value))}
        aria-label={t("slider")}
        aria-valuetext={label}
        className="h-11 w-full cursor-pointer accent-[#0b6b4c]"
      />
      <TabStateProvider initial={PLANS.findIndex((plan) => plan.slug === "equipe")}>
        <Tabs
          label={t("plan")}
          className="mt-2"
          listClassName="[&>button]:px-1"
          items={PLANS.map((plan) => {
            const example = referralExample(rules, plan.monthlyCents);
            const money = (cents: number) => formatBrl(cents * people, locale);
            const sub = isFlatRate(rules)
              ? t("resultFlat", { months: example.months, monthly: money(example.bars[0]) })
              : t("result", { months: example.months, first: money(example.bars[0]), rest: money(example.bars[1] ?? 0) });
            return {
              id: plan.slug,
              label: plan.slug.charAt(0).toUpperCase() + plan.slug.slice(1),
              content: (
                <div className="pt-4" data-plan={plan.slug}>
                  <p className="text-[clamp(38px,9vw,56px)] font-semibold leading-none tracking-[-0.04em] tabular-nums">{money(example.totalCents)}</p>
                  <p className="mt-3 text-[16px] text-ink-2">{sub}</p>
                </div>
              ),
            };
          })}
        />
      </TabStateProvider>
      <p className="mt-5 border-t border-ink/15 pt-4 text-[14px] text-ink-2">{t("note", { months: Math.min(12, rules.commissionMonths) })}</p>
    </div>
  );
}
