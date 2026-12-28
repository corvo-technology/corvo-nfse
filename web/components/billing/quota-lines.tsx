"use client";

import { useLocale, useTranslations } from "next-intl";
import { UsageBar } from "@/components/workspaces/usage-bar";
import type { QuotaLine, Quotas } from "@/lib/quotas";
import { cn } from "@/lib/utils";

const numbers = (locale: string) => new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US");

function Line({ label, line, compact }: { label: string; line: QuotaLine; compact: boolean }) {
  const t = useTranslations("Quota");
  const nf = numbers(useLocale());
  const text = t("of", { used: nf.format(line.used), total: nf.format(line.total) });
  return (
    <div className="flex flex-col gap-1.5">
      <p className={cn("flex flex-wrap items-baseline justify-between gap-x-3", compact ? "text-[13px]" : "text-[14px]")}>
        <span className="text-text-2">{label}</span>
        <span className={cn("font-semibold tabular-nums", line.left === 0 ? "text-warn" : "text-text")}>{text}</span>
      </p>
      <UsageBar used={line.used} total={line.total} label={`${label}: ${text}`} className={compact ? "h-[5px]" : "h-1.5"} />
    </div>
  );
}

/** What is left in the pack opened with an avulsa, when there is one. */
export function PackLine({ pack, className }: { pack: number; className?: string }) {
  const t = useTranslations("Quota");
  if (pack <= 0) return null;
  return <p data-testid="pack-line" className={cn("text-[12.5px] text-text-3", className)}>{t("pack", { count: pack })}</p>;
}

/**
 * The notes of the period by type: two lines with their bars, or, on an unlimited plan, how many
 * were issued. Under them, what happens with the avulsas.
 */
export function QuotaLines({ quotas, avulso, compact = false, columns = false }: { quotas: Quotas; avulso: number; compact?: boolean; /** Types side by side from sm up, without the line about the avulsas: the screen says it itself. */ columns?: boolean }) {
  const t = useTranslations("Quota");
  const nf = numbers(useLocale());
  const small = "text-[12.5px] text-text-3";

  if (quotas.unlimited)
    return (
      <div data-testid="quota-unlimited" className="flex flex-col gap-1.5">
        <p className={cn("font-semibold tabular-nums text-text", compact ? "text-[20px]" : "text-[32px] leading-none tracking-[-0.03em]")}>{t("emitted", { count: nf.format(quotas.emitted) })}</p>
        <p className={compact ? small : "text-[14px] text-text-2"}>{t("unlimited")}</p>
        <p className={small}>{t("kept")}</p>
      </div>
    );

  return (
    <div data-testid="quota-lines" className="flex flex-col gap-3">
      <div className={columns ? "grid gap-x-8 gap-y-3 sm:grid-cols-2" : "contents"}>
        <Line label={t("services")} line={quotas.services} compact={compact} />
        {quotas.products && <Line label={t("products")} line={quotas.products} compact={compact} />}
      </div>
      {!columns && <p className={small}>{t("fallback", { count: avulso })}</p>}
      <PackLine pack={quotas.pack} />
    </div>
  );
}
