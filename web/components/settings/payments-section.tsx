"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ApiError, billing as billingApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { useSharedPlan } from "@/lib/shared-plan";
import type { BillingPlan } from "@/lib/types";
import { useApiErrorText } from "@/lib/use-api-error";
import { PaymentsCard } from "@/components/settings/payments-card";
import { useToast } from "@/components/ui/toast";

/** "Cartão e recibos": only for who may see the payments, and never inside a shared workspace. */
export function PaymentsSection() {
  const apiError = useApiErrorText();
  const tb = useTranslations("Billing");
  const { can } = useAuth();
  const { error: toastError, success } = useToast();
  const billingEnabled = useBillingEnabled();
  const shared = useSharedPlan();
  const visible = billingEnabled && !shared && can("billing.payments.view");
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
    if (!visible) return;
    let cancelled = false;
    load(() => cancelled);
    return () => { cancelled = true; };
  }, [load, visible]);

  if (!visible) return null;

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

  return <PaymentsCard billing={billing} failed={failed} canManage={can("billing.manage")} busy={busy} onPortal={() => void openPortal()} onCancelPix={() => void cancelPix()} />;
}
