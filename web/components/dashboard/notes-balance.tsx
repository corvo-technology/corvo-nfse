"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { BillingPlan } from "@/lib/types";
import { UsageBar } from "@/components/workspaces/usage-bar";
import { PackLine, QuotaLines } from "@/components/billing/quota-lines";
import { hasQuota, quotasOf } from "@/lib/quotas";

/** Notes the account can issue right now: what is left of the plan (zero if it lapsed) plus the avulso balance. */
export function availableNotes(plan: BillingPlan): number {
  const planLeft = plan.subscription.blocked ? 0 : plan.usage.creditsRemaining;
  return planLeft + plan.usage.avulsoBalance;
}

/**
 * The notes of the period in the sidebar: the two quotas of the plan (or the count of an unlimited
 * one). Without a plan in force there is no quota to show, only the avulsas that pay.
 */
export function NotesBalance({ plan, onNavigate, billingLink = true }: { plan: BillingPlan; onNavigate?: () => void; /** False for who cannot open the billing page. */ billingLink?: boolean }) {
  const t = useTranslations("Sidebar");
  const tq = useTranslations("Quota");
  const { usage } = plan;
  const quotas = quotasOf(usage);
  // A lapsed plan cannot issue, so its leftover notes are not available.
  const showQuotas = !plan.subscription.blocked && hasQuota(quotas);

  return (
    <div className="flex flex-none flex-col gap-2.5 rounded-[11px] border border-border bg-surface p-3.5">
      {showQuotas ? (
        <QuotaLines quotas={quotas} avulso={usage.avulsoBalance} compact />
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[14px] text-text-2">{t("notesAvailable")}</span>
            <span data-testid="notes-available" className={cn("text-[20px] font-semibold tabular-nums", usage.avulsoBalance === 0 ? "text-warn" : "text-text")}>{usage.avulsoBalance}</span>
          </div>
          {usage.avulsoBalance > 0 && <p className="text-[12.5px] text-text-3">{tq("noPlan", { count: usage.avulsoBalance })}</p>}
          <PackLine pack={quotas.pack} />
        </>
      )}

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
