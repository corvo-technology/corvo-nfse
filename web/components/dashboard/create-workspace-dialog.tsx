"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { activeTenant, useSharedPlan } from "@/lib/shared-plan";
import { useApiErrorText } from "@/lib/use-api-error";
import { useWorkspaceUsage } from "@/lib/use-workspace-usage";
import { errorCodeKey } from "@/lib/api-errors";
import { newCreationKey, workspaceLabel, WORKSPACE_NAME_MAX, WORKSPACE_NAME_MIN } from "@/lib/workspaces";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { LimitField, parseLimit } from "@/components/workspaces/limit-field";

export function CreateWorkspaceDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("Workspace");
  const ts = useTranslations("SharedPlan");
  const tc = useTranslations("Common");
  const apiError = useApiErrorText();
  const { session, createWorkspace, can } = useAuth();
  const billingEnabled = useBillingEnabled();
  const shared = useSharedPlan();
  const [name, setName] = useState("");
  const [creationKey] = useState(newCreationKey);
  const [billing, setBilling] = useState<"shared" | "own">("shared");
  const [limit, setLimit] = useState("");
  const [limitInvalid, setLimitInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [needsPlan, setNeedsPlan] = useState(false);
  const group = useId();
  const valid = name.trim().length >= WORKSPACE_NAME_MIN;

  // The principal is the workspace whose plan would be used: this one, or its payer when this one already uses another's.
  const tenants = session?.availableTenants ?? [];
  const current = activeTenant(session);
  const principal = current?.sharesPlan ? tenants.find((item) => item.tenantId === current.payerTenantId) : current;
  // `sharesPlan` is absent on an older API, which does not take the choice.
  const canShare = billingEnabled && typeof current?.sharesPlan === "boolean" && principal?.isOwner === true && principal.planActive === true && !principal.sharesPlan;
  // Only the principal itself reads what is left of its plan.
  const usage = useWorkspaceUsage(canShare && principal === current);
  const remaining = usage.data?.role === "payer" ? usage.data.remaining : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    const parsed = parseLimit(limit);
    if (canShare && billing === "shared" && !parsed.ok) { setLimitInvalid(true); return; }
    setBusy(true);
    setFailure(null);
    try {
      if (!canShare) await createWorkspace(name.trim(), creationKey);
      else await createWorkspace(name.trim(), creationKey, billing === "own" || !parsed.ok ? { billing: "own" } : { billing: "shared", monthlyLimit: parsed.value });
      onClose();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code && errorCodeKey(cause.code) === "workspace_plan_required") setNeedsPlan(true);
      else setFailure(apiError(cause, t("createFailed")));
      setBusy(false);
    }
  }

  const choice = (value: "shared" | "own", title: string, text: string) => (
    <label className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border p-3.5 ${billing === value ? "border-accent bg-accent-surface" : "border-border"}`}>
      <input type="radio" name={group} value={value} checked={billing === value} onChange={() => setBilling(value)} aria-describedby={`${group}-${value}`} aria-labelledby={`${group}-${value}-title`} className="mt-1 h-4 w-4 flex-none accent-[var(--accent)]" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span id={`${group}-${value}-title`} className="break-words text-[14px] font-medium text-text">{title}</span>
        <span id={`${group}-${value}`} className="text-[13px] text-text-2">{text}</span>
      </span>
    </label>
  );

  return (
    <Modal open onClose={onClose} title={t("createTitle")}>
      {needsPlan ? (
        <div className="flex flex-col gap-4">
          <p role="alert" className="text-[13.5px] text-text-2">{t("planRequired")}</p>
          <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <Button variant="secondary" size="lg" onClick={onClose}>{tc("close")}</Button>
            {!shared && can("billing.payments.view") && <Link href="/app/billing" className="btn btn-accent min-h-11" onClick={onClose}>{t("seePlans")}</Link>}
          </div>
        </div>
      ) : (
        <form noValidate className="flex flex-col gap-5" onSubmit={submit}>
          {!canShare && (
            <div className="flex flex-col gap-1.5 text-[13px] text-text-3">
              <p>{t(shared ? "separateHint" : "createHint")}</p>
              {!shared && <p>{t("ownPlanHint")}</p>}
            </div>
          )}
          <Field label={t("nameLabel")}>
            {(c) => (
              <input {...c} type="text" autoFocus required minLength={WORKSPACE_NAME_MIN} maxLength={WORKSPACE_NAME_MAX} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className="field min-h-11" />
            )}
          </Field>
          {canShare && principal && (
            <>
              <fieldset className="flex flex-col gap-2.5">
                <legend className="field-label mb-1.5">{ts("create.source")}</legend>
                {choice("shared", ts("create.sharedTitle", { name: workspaceLabel(principal, tenants, t("unnamed")) }), remaining === null ? ts("create.sharedText") : ts("create.sharedTextRemaining", { count: remaining }))}
                {choice("own", ts("create.ownTitle"), ts("create.ownText"))}
              </fieldset>
              {billing === "shared" && (
                <LimitField label={ts("limit.optionalLabel")} hint={ts("limit.createHint")} error={limitInvalid ? ts("limit.invalid") : undefined} value={limit} onChange={(next) => { setLimit(next); setLimitInvalid(false); }} />
              )}
              <p className="flex items-start gap-2 text-[13px] text-text-2">
                <Check size={15} aria-hidden className="mt-0.5 flex-none text-accent" />
                {ts("create.separate")}
              </p>
            </>
          )}
          {failure && <div role="alert" className="banner banner-danger">{failure}</div>}
          <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <Button variant="secondary" size="lg" onClick={onClose}>{tc("cancel")}</Button>
            <Button type="submit" variant="accent" size="lg" loading={busy} disabled={!valid}>{t("submit")}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
