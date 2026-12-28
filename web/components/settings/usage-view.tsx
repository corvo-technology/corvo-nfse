"use client";

import Link from "next/link";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { WorkspaceUsage, WorkspaceUsageRow } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { activeTenant, periodDate } from "@/lib/shared-plan";
import { CreateWorkspaceDialog } from "@/components/dashboard/create-workspace-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LimitDialog } from "@/components/workspaces/limit-dialog";
import { UsageBar } from "@/components/workspaces/usage-bar";
import { QuotaLines } from "@/components/billing/quota-lines";
import { hasQuota, quotaLine, type Quotas } from "@/lib/quotas";

type Payer = Extract<WorkspaceUsage, { role: "payer" }>;
type Shared = Extract<WorkspaceUsage, { role: "shared" }>;

/** The quotas of the payer; an answer without them by type reads as service notes only. */
function quotasOfPayer(usage: Payer): Quotas {
  return {
    unlimited: usage.unlimited === true,
    services: usage.services ? quotaLine(usage.services) : { used: usage.used, total: usage.included, left: usage.remaining },
    products: usage.products ? quotaLine(usage.products) : null,
    pack: usage.packRemaining ?? 0,
    emitted: usage.emitted ?? usage.used,
  };
}

/** The large number of the month, what it is out of, and its bar. */
function Figure({ used, total, caption, barLabel }: { used: number; total: number | null; caption: string; barLabel: string }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-baseline gap-x-2.5">
        <span className="text-[52px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-text">{used}</span>
        <span className="text-[15px] text-text-2">{caption}</span>
      </p>
      {total !== null && <UsageBar used={used} total={total} label={barLabel} />}
    </div>
  );
}

/** Inside a shared workspace: its own notes and who pays. No price, plan name, total or other workspace. */
export function SharedUsage({ usage }: { usage: Shared }) {
  const t = useTranslations("SharedPlan.usage");
  const locale = useLocale();
  const date = periodDate(usage.periodEnd, locale);
  const { used, monthlyLimit, remaining, payerContactName } = usage;

  return (
    <>
      <Card className="flex flex-col gap-4 p-5 sm:p-6">
        <h2 className="text-[15px] font-medium text-text">{t("monthTitle")}</h2>
        <Figure used={used} total={monthlyLimit} caption={monthlyLimit === null ? t("usedNoLimit", { count: used }) : t("ofTotal", { total: monthlyLimit })} barLabel={t("barLabel", { used, total: monthlyLimit ?? 0 })} />
        {monthlyLimit !== null && remaining !== null && (
          <p className="text-[14px] text-text-2">
            {t("left", { count: remaining })}
            {date && <> {t("limitRenews", { date })}</>}
          </p>
        )}
      </Card>
      <Card className="flex flex-col gap-1.5 p-5 sm:p-6">
        <h2 className="text-[15px] font-medium text-text">{t("whoPays")}</h2>
        <p className="text-[14px] text-text-2">{payerContactName ? t("whoPaysText", { name: payerContactName }) : t("whoPaysUnknown")}</p>
      </Card>
    </>
  );
}

export function PayerUsage({ usage, initialLimitOf, onChanged }: { usage: Payer; initialLimitOf: string | null; onChanged: () => void }) {
  const t = useTranslations("SharedPlan.usage");
  const tw = useTranslations("Workspace");
  const tq = useTranslations("Quota");
  const locale = useLocale();
  const { session, can } = useAuth();
  const isOwner = activeTenant(session)?.isOwner === true;
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(initialLimitOf);
  const date = periodDate(usage.periodEnd, locale);
  const shared = usage.workspaces.some((row) => !row.isPrincipal);
  const rows = [...usage.workspaces].sort((a, b) => Number(b.isPrincipal) - Number(a.isPrincipal));
  const edited = isOwner ? rows.find((row) => row.id === editing && !row.isPrincipal) : undefined;
  const name = (row: WorkspaceUsageRow) => row.name || tw("unnamed");
  const quotas = quotasOfPayer(usage);

  const action = (row: WorkspaceUsageRow) =>
    !row.isPrincipal && isOwner ? (
      <Button variant="secondary" size="lg" onClick={() => setEditing(row.id)} aria-label={t(row.monthlyLimit === null ? "setLimitOf" : "changeLimitOf", { name: name(row) })}>
        {t(row.monthlyLimit === null ? "setLimit" : "changeLimit")}
      </Button>
    ) : null;
  const limitBar = (row: WorkspaceUsageRow) => row.monthlyLimit !== null && <UsageBar used={row.used} total={row.monthlyLimit} label={t("rowBar", { name: name(row), used: row.used, total: row.monthlyLimit })} className="h-[5px]" />;
  const principalNote = (row: WorkspaceUsageRow) => row.isPrincipal && <span className="block text-[12.5px] text-text-3">{t("isPrincipal")}</span>;
  const create = isOwner && (
    <Button variant="secondary" size="lg" onClick={() => setCreating(true)}>{tw("create")}</Button>
  );
  const planCard = (
    <Card className="flex flex-col gap-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[15px] font-medium text-text">{t("planName", { name: usage.planName })}</h2>
        {date && <p className="text-[14px] text-text-2">{t("renews", { date })}</p>}
      </div>
      {hasQuota(quotas) ? (
        <QuotaLines quotas={quotas} avulso={usage.avulsoBalance} columns />
      ) : (
        <p className="text-[14px] text-text-2">{tq("noPlan", { count: usage.avulsoBalance })}</p>
      )}
      <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p data-testid="avulso-balance" className="text-[14px] font-medium tabular-nums text-text">{t("avulsas", { count: usage.avulsoBalance })}</p>
          {/* On an unlimited plan the quotas above already say they are kept. */}
          {!quotas.unlimited && hasQuota(quotas) && <p className="text-[13px] text-text-3">{t("avulsasText")}</p>}
        </div>
        {can("billing.payments.view") && (
          <div className="flex flex-col gap-2.5 sm:flex-row">
            {!quotas.unlimited && <Link href="/app/billing" className="btn btn-accent min-h-11 justify-center">{t("buy")}</Link>}
            <Link href="/app/billing#plans-heading" className="btn btn-secondary min-h-11 justify-center">{t("changePlan")}</Link>
          </div>
        )}
      </div>
    </Card>
  );

  return (
    <>
      {planCard}

      {shared ? (
        <Card className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[15px] font-medium text-text">{t("whoUses")}</h2>
            {create}
          </div>
          <table className="hidden w-full text-left text-[14px] sm:table">
            <thead className="text-[12.5px] text-text-3">
              <tr>
                <th scope="col" className="pb-2 pr-3 font-normal">{t("columns.workspace")}</th>
                <th scope="col" className="pb-2 pr-3 font-normal">{t("columns.used")}</th>
                <th scope="col" className="pb-2 pr-3 font-normal">{t("columns.limit")}</th>
                <th scope="col" className="pb-2 text-right font-normal">{t("columns.action")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <th scope="row" className="max-w-[220px] break-words py-3 pr-3 font-medium text-text">{name(row)}{principalNote(row)}</th>
                  <td className="py-3 pr-3 tabular-nums text-text-2">{row.used}</td>
                  <td className="py-3 pr-3 text-text-2">
                    <span className="flex w-28 flex-col gap-1.5">
                      <span className="tabular-nums">{row.monthlyLimit === null ? t("noLimit") : t("usedOfLimit", { used: row.used, total: row.monthlyLimit })}</span>
                      {limitBar(row)}
                    </span>
                  </td>
                  <td className="py-3 text-right">{action(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col sm:hidden">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-col gap-2 border-t border-border py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 break-words text-[14px] font-medium text-text">{name(row)}{principalNote(row)}</p>
                  <p className="flex-none text-[13px] tabular-nums text-text-2">{row.monthlyLimit === null ? t("usedCount", { count: row.used }) : t("usedOfLimit", { used: row.used, total: row.monthlyLimit })}</p>
                </div>
                {limitBar(row)}
                {!row.isPrincipal && (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[13px] text-text-3">{row.monthlyLimit === null || row.remaining === null ? t("noLimit") : t("left", { count: row.remaining })}</p>
                    {action(row)}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        isOwner && (
          <Card className="flex flex-col items-start gap-3 p-5 sm:p-6">
            <h2 className="text-[15px] font-medium text-text">{t("inviteTitle")}</h2>
            <p className="text-[14px] text-text-2">{t("inviteText")}</p>
            {create}
          </Card>
        )
      )}

      {creating && <CreateWorkspaceDialog onClose={() => setCreating(false)} />}
      {edited && <LimitDialog workspace={{ ...edited, name: name(edited) }} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />}
    </>
  );
}
