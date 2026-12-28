"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSharedTab } from "@/components/site/tabs";
import { CONTAINER, H1 } from "@/components/site/ui";
import { PLAN_CYCLES, recommendForNotes } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { cn } from "@/lib/utils";
import { NoBreakTerms } from "@/lib/blog/inline";

export const CALCULATOR_NOTES = { min: 0, max: 1500, initial: 180 };
export const CALCULATOR_PRODUCTS = { min: 0, max: 6000, initial: 0, step: 10 };

/** One of the two amounts: the big number and its slider. */
function Amount({ value, count, unit, label, valueText, range, onChange }: { value: number; count: string; unit: string; label: string; valueText: string; range: { min: number; max: number; step?: number }; onChange: (value: number) => void }) {
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-baseline gap-x-3" aria-hidden>
        <span className="text-[clamp(56px,9vw,104px)] font-semibold leading-none tracking-[-0.05em] text-accent tabular-nums">{count}</span>
        <span className="text-[20px] text-text-2">
          <NoBreakTerms text={unit} />
        </span>
      </p>
      <input type="range" min={range.min} max={range.max} step={range.step ?? 1} value={value} onChange={(event) => onChange(Number(event.target.value))} aria-label={label} aria-valuetext={valueText} className="mt-4 h-11 w-full cursor-pointer accent-[var(--accent)]" />
    </div>
  );
}

/**
 * The opening of the pricing page: how many notes a month of each type, and the cheapest way to get
 * them. The billing cycle is the one picked in the plans section, whose tabs follow `PLAN_CYCLES`.
 */
export function NotesCalculator() {
  const t = useTranslations("SitePricing.calculator");
  const locale = useLocale();
  const cycle = PLAN_CYCLES[useSharedTab()];
  const [notes, setNotes] = useState(CALCULATOR_NOTES.initial);
  const [products, setProducts] = useState(CALCULATOR_PRODUCTS.initial);
  const option = recommendForNotes(notes, cycle, products)?.option;
  const nf = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US");
  const plan = option?.planSlug && option.planSlug.charAt(0).toUpperCase() + option.planSlug.slice(1);
  const name = !option ? t("empty") : !plan ? t("avulsoOnly") : option.avulsoUnits ? t("planExtra", { plan, count: option.avulsoUnits }) : t("plan", { plan });

  return (
    <section aria-labelledby="pricing-title" className="px-6 pb-4 pt-14">
      <div className={CONTAINER}>
        <h1 id="pricing-title" className={cn(H1, "max-w-[900px]")}>{t("title")}</h1>
        <div className="mt-10 grid items-end gap-x-14 gap-y-8 min-[944px]:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
          <div className="flex min-w-0 flex-col gap-6">
            <Amount value={notes} count={nf.format(notes)} unit={t("unit")} label={t("slider")} valueText={t("value", { count: nf.format(notes) })} range={CALCULATOR_NOTES} onChange={setNotes} />
            <Amount value={products} count={nf.format(products)} unit={t("productsUnit")} label={t("productsSlider")} valueText={t("productsValue", { count: nf.format(products) })} range={CALCULATOR_PRODUCTS} onChange={setProducts} />
          </div>
          <div aria-live="polite" data-testid="calculator-result" className="min-w-0 rounded-[10px] border border-border-strong bg-[#101010] p-6">
            <p className="text-[18px] font-semibold">{name}</p>
            <p className="mt-3 text-[36px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{brl(option?.totalCents ?? 0)}</p>
            <p className="mt-2 text-[15px] text-text-2">{t(cycle === "annual" ? "perMonthAnnual" : "perMonth")}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
