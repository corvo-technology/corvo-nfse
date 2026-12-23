"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSharedTab } from "@/components/site/tabs";
import { CONTAINER, H1 } from "@/components/site/ui";
import { PLAN_CYCLES, recommendForNotes } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { cn } from "@/lib/utils";

export const CALCULATOR_NOTES = { min: 3, max: 1200, initial: 180 };

/**
 * The opening of the pricing page: how many notes a month, and the cheapest way to get them. The
 * billing cycle is the one picked in the plans section, whose tabs follow `PLAN_CYCLES`.
 */
export function NotesCalculator() {
  const t = useTranslations("SitePricing.calculator");
  const locale = useLocale();
  const cycle = PLAN_CYCLES[useSharedTab()];
  const [notes, setNotes] = useState(CALCULATOR_NOTES.initial);
  const { option } = recommendForNotes(notes, cycle)!;
  const count = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US").format(notes);
  const plan = option.planSlug && option.planSlug.charAt(0).toUpperCase() + option.planSlug.slice(1);
  const name = !plan ? t("avulsoOnly") : option.avulsoUnits ? t("planExtra", { plan, count: option.avulsoUnits }) : t("plan", { plan });

  return (
    <section aria-labelledby="pricing-title" className="px-6 pb-4 pt-14">
      <div className={CONTAINER}>
        <h1 id="pricing-title" className={cn(H1, "max-w-[900px]")}>{t("title")}</h1>
        <div className="mt-10 grid items-end gap-x-14 gap-y-8 min-[944px]:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
          <div className="min-w-0">
            <p className="flex items-baseline gap-3" aria-hidden>
              <span className="text-[clamp(72px,14vw,144px)] font-semibold leading-none tracking-[-0.05em] text-accent tabular-nums">{count}</span>
              <span className="text-[20px] text-text-2">{t("unit")}</span>
            </p>
            <input
              type="range"
              min={CALCULATOR_NOTES.min}
              max={CALCULATOR_NOTES.max}
              step={1}
              value={notes}
              onChange={(event) => setNotes(Number(event.target.value))}
              aria-label={t("slider")}
              aria-valuetext={t("value", { count })}
              className="mt-6 h-11 w-full cursor-pointer accent-[var(--accent)]"
            />
          </div>
          <div aria-live="polite" data-testid="calculator-result" className="min-w-0 rounded-[10px] border border-border-strong bg-[#101010] p-6">
            <p className="text-[18px] font-semibold">{name}</p>
            <p className="mt-3 text-[36px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{brl(option.totalCents)}</p>
            <p className="mt-2 text-[15px] text-text-2">{t(cycle === "annual" ? "perMonthAnnual" : "perMonth")}</p>
            <p className="mt-4 border-t border-border pt-4 text-[15px] text-text-2">{t("perNote", { price: brl(Math.round(option.totalCents / notes)) })}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
