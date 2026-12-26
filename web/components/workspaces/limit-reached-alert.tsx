"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ApiError, workspaces } from "@/lib/api";
import { errorCodeKey } from "@/lib/api-errors";
import { useAuth } from "@/lib/auth";
import { activeTenant, periodDate } from "@/lib/shared-plan";
import { useWorkspaceUsage } from "@/lib/use-workspace-usage";
import { workspaceLabel } from "@/lib/workspaces";
import { Button } from "@/components/ui/button";

/** Why the issue was refused for lack of notes: this workspace's limit, or, on another's plan, the plan itself. */
export type Blocked = "limit" | "plan";

export function blockedReason(cause: unknown, shared: boolean): Blocked | null {
  if (!(cause instanceof ApiError) || !cause.code) return null;
  const key = errorCodeKey(cause.code);
  if (key === "workspace_limit_reached") return "limit";
  return shared && ["insufficient_credits", "quota_exceeded", "monthly_limit_exceeded", "plan_blocked"].includes(key) ? "plan" : null;
}

/** Above the issuing form, which keeps what was typed: who can give more notes, and a button that asks them. */
export function LimitReachedAlert({ reason }: { reason: Blocked }) {
  const t = useTranslations("SharedPlan.reached");
  const tw = useTranslations("Workspace");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const { session, can } = useAuth();
  // Without the permission the alert still says what happened and offers the request.
  const usage = useWorkspaceUsage(can("billing.view"));
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const tenant = activeTenant(session);
  const name = tenant ? workspaceLabel(tenant, session!.availableTenants, tw("unnamed")) : tw("unnamed");
  const data = usage.data?.role === "shared" ? usage.data : null;
  const date = periodDate(data?.periodEnd, locale);
  const payer = data?.payerContactName;

  async function ask() {
    if (state === "sending") return;
    setState("sending");
    try {
      const result = await workspaces.requestLimit();
      setState(result.requested || result.alreadyRequested ? "sent" : "failed");
    } catch {
      setState("failed");
    }
  }

  return (
    <div role="alert" tabIndex={-1} data-form-alert className="banner banner-warn flex-col items-start gap-2">
      <p className="text-[15px] font-semibold text-text">{t(reason === "limit" ? "title" : "planTitle")}</p>
      {reason === "limit" ? (
        <>
          <p>
            {data?.monthlyLimit != null ? t("used", { name, count: data.monthlyLimit }) : t("usedUnknown", { name })}
            {date && <> {t("renews", { date })}</>}
          </p>
          <p>{payer ? t("ask", { payer }) : t("askUnknown")}</p>
        </>
      ) : (
        <p>{payer ? t("planText", { payer }) : t("planTextUnknown")}</p>
      )}
      {usage.failed && !data && <Button variant="ghost" size="lg" onClick={usage.reload}>{tc("retry")}</Button>}
      {reason === "limit" && (state === "sent" ? (
        <p role="status" className="font-medium text-text">{t("sent")}</p>
      ) : (
        <>
          <Button variant="accent" size="lg" loading={state === "sending"} onClick={() => void ask()}>{t("button")}</Button>
          {state === "failed" && <p role="status">{t("requestFailed")}</p>}
        </>
      ))}
    </div>
  );
}
