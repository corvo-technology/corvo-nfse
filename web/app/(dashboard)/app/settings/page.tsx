"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { ApiError, billing as billingApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { BillingPlan } from "@/lib/types";
import { OfficeModeCard } from "@/components/settings/office-mode-card";
import { useOfficeMode } from "@/lib/use-office-mode";
import { WorkspaceNameCard } from "@/components/settings/workspace-name-card";
import { DeletionSection } from "@/components/settings/deletion-section";
import { PaymentsCard } from "@/components/settings/payments-card";
import { ReferralSettingsTermsLink } from "@/components/referrals/settings-terms-link";
import { NameForm } from "@/components/profile/name-form";
import { WeeklySummaryToggle } from "@/components/profile/weekly-summary-toggle";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { useToast } from "@/components/ui/toast";
import { useApiErrorText } from "@/lib/use-api-error";
import { useSharedPlan } from "@/lib/shared-plan";

export default function SettingsPage() {
  const t = useTranslations("Settings");
  const apiError = useApiErrorText();
  const tc = useTranslations("Common");
  const tb = useTranslations("Billing");
  const { can, profile, tenantId } = useAuth();
  const tp = useTranslations("Profile");
  const { error: toastError, success } = useToast();
  const billingEnabled = useBillingEnabled();
  const shared = useSharedPlan();
  const canManage = can("billing.manage");
  const isAdmin = can("settings.manage");
  const { settings: officeSettings, setSettings: setOfficeSettings } = useOfficeMode(isAdmin);
  // null while loading.
  const [billing, setBilling] = useState<BillingPlan | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<"portal" | "cancel-pix" | null>(null);

  const load = useCallback((isCancelled: () => boolean = () => false) => {
    billingApi
      .plan()
      .then((plan) => { if (!isCancelled()) { setBilling(plan); setFailed(false); } })
      .catch(() => { if (!isCancelled()) setFailed(true); });
  }, []);

  useEffect(() => {
    if (!billingEnabled || shared) return;
    let cancelled = false;
    load(() => cancelled);
    return () => { cancelled = true; };
  }, [load, billingEnabled, shared]);

  const fail = (cause: unknown) => {
    if (cause instanceof ApiError && cause.status === 429) toastError(tb("errors.ERROR_RATE_LIMIT_EXCEEDED", { seconds: cause.retryAfterSeconds ?? 60 }));
    else if (cause instanceof ApiError && cause.status === 409) toastError(tb("errors.customer_required"));
    else toastError(apiError(cause, tb("errors.generic")));
  };

  const openPortal = async () => {
    if (busy) return;
    setBusy("portal");
    try {
      window.location.assign((await billingApi.portal()).url);
    } catch (cause) {
      fail(cause);
      setBusy(null);
    }
  };

  const cancelPix = async () => {
    if (busy) return;
    setBusy("cancel-pix");
    try {
      await billingApi.cancelPix();
      success(tb("pixCancelled"));
      load();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <PageHeader title={t("title")} subtitle={t("subtitle")} />

      <section aria-labelledby="profile-title" className="dash-in flex flex-col gap-4 rounded-[12px] border border-border p-5">
        <div className="flex flex-col gap-1">
          <h2 id="profile-title" className="text-[14px] font-medium text-text">{tp("title")}</h2>
          <p className="text-[13px] text-text-3">{tp("subtitle", { email: profile?.email ?? "" })}</p>
        </div>
        <NameForm key={profile?.name ?? ""} initial={profile?.name ?? ""} submitLabel={tp("save")} />
        {billingEnabled && <WeeklySummaryToggle key={String(profile?.weeklySummary)} initial={profile?.weeklySummary !== false} />}
      </section>

      {isAdmin && <WorkspaceNameCard key={tenantId} />}

      {isAdmin && officeSettings && (officeSettings.proxyModeAvailable || officeSettings.proxyMode) && <OfficeModeCard settings={officeSettings} onChange={setOfficeSettings} />}

      {billingEnabled && !shared && can("billing.payments.view") && <PaymentsCard billing={billing} failed={failed} canManage={canManage} busy={busy} onPortal={() => void openPortal()} onCancelPix={() => void cancelPix()} />}

      <DeletionSection key={`deletion-${tenantId}`} />

      <ReferralSettingsTermsLink />
    </div>
  );
}
