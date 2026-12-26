"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { BillingPlan } from "@/lib/types";
import { UsageBar } from "@/components/workspaces/usage-bar";

/** Notes the account can issue right now: what is left of the plan (zero if it lapsed) plus the avulso balance. */
export function availableNotes(plan: BillingPlan): number {
  const planLeft = plan.subscription.blocked ? 0 : plan.usage.creditsRemaining;
  return planLeft + plan.usage.avulsoBalance;
}

/**
 * "How many notes can I issue right now": what is left of the plan plus the avulso balance.
 * The usage bar only exists when there is a plan quota to measure against.
 */
export function NotesBalance({ plan, onNavigate, billingLink = true }: { plan: BillingPlan; onNavigate?: () => void; /** False for who cannot open the billing page. */ billingLink?: boolean }) {
  const t = useTranslations("Sidebar");
  const { usage } = plan;
  const total = usage.monthlyAllowance;
  // A lapsed plan cannot issue, so its leftover notes are not available.
  const planLeft = plan.subscription.blocked ? 0 : usage.creditsRemaining;
  const available = availableNotes(plan);
  const pct = total > 0 ? Math.min(100, Math.round((usage.creditsUsed / total) * 100)) : 0;
  const nearLimit = pct >= 80;

  return (
    <div className="flex flex-none flex-col gap-2.5 rounded-[11px] border border-border bg-surface p-3.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[14px] text-text-2">{t("notesAvailable")}</span>
        <span data-testid="notes-available" className={cn("text-[20px] font-semibold tabular-nums", available === 0 ? "text-warn" : "text-text")}>{available}</span>
      </div>

      {total > 0 && (
        <div className="flex flex-col gap-1.5">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={usage.creditsUsed}
            aria-label={t("creditsUsed", { used: usage.creditsUsed, total })}
            className="h-[5px] overflow-hidden rounded-full bg-track"
          >
            <div className={cn("h-full rounded-full transition-[width] duration-500", nearLimit ? "bg-warn" : "bg-accent")} style={{ width: `${pct}%` }} />
          </div>
          <p className="text-[12.5px] text-text-3">{t("planLine", { left: planLeft, total })}</p>
        </div>
      )}
      {usage.avulsoBalance > 0 && <p className="text-[12.5px] text-text-3">{t("avulsoLine", { count: usage.avulsoBalance })}</p>}

      {billingLink && (
        <Link href="/app/billing" onClick={onNavigate} className="-mb-1.5 flex min-h-11 items-center text-[14px] font-medium text-accent transition-opacity hover:opacity-80">
          {t("buyNotes")}
        </Link>
      )}
    </div>
  );
}

/** Inside a shared workspace: what is left of its monthly limit, with nothing to buy. */
export function LimitBalance({ left, used, limit }: { left: number; used: number; limit: number }) {
  const t = useTranslations("Sidebar");
  return (
    <div className="flex flex-none flex-col gap-2.5 rounded-[11px] border border-border bg-surface p-3.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[14px] text-text-2">{t("notesAvailable")}</span>
        <span data-testid="notes-available" className={cn("text-[20px] font-semibold tabular-nums", left === 0 ? "text-warn" : "text-text")}>{left}</span>
      </div>
      <UsageBar used={used} total={limit} label={t("creditsUsed", { used, total: limit })} className="h-[5px]" />
      <p className="text-[12.5px] text-text-3">{t("limitLine", { left, total: limit })}</p>
    </div>
  );
}
