"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { useWorkspaceUsage } from "@/lib/use-workspace-usage";
import { PaymentsSection } from "@/components/settings/payments-section";
import { UsageStatement } from "@/components/settings/usage-statement";
import { PayerUsage, SharedUsage } from "@/components/settings/usage-view";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export default function UsagePage() {
  const t = useTranslations("SharedPlan.usage");
  const tc = useTranslations("Common");
  const router = useRouter();
  const { tenantId } = useAuth();
  const billingEnabled = useBillingEnabled();
  const usage = useWorkspaceUsage(billingEnabled);
  // "Mudar limite" on the home screen arrives as ?limit=<workspace>.
  const [limitOf] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("limit")));

  // A self-hosted instance has no plan to show.
  useEffect(() => {
    if (!billingEnabled) router.replace("/app/settings");
  }, [billingEnabled, router]);
  if (!billingEnabled) return null;

  const data = usage.data;
  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      {!data && usage.failed && (
        <div role="alert" className="banner banner-danger flex-wrap items-center justify-between gap-3">
          <span>{t("loadFailed")}</span>
          <Button variant="secondary" size="lg" onClick={usage.reload}>{tc("retry")}</Button>
        </div>
      )}
      {!data && !usage.failed && (
        <div role="status" aria-busy="true" aria-label={tc("loading")} className="flex flex-col gap-6">
          <Skeleton className="h-[230px] rounded-[12px]" />
          <Skeleton className="h-[180px] rounded-[12px]" />
        </div>
      )}
      {data?.role === "shared" && <SharedUsage usage={data} />}
      {data?.role === "payer" && <PayerUsage usage={data} initialLimitOf={limitOf} onChanged={usage.reload} />}
      {data && <UsageStatement key={tenantId} shared={data.role === "shared"} divided={data.role === "payer" && data.workspaces.some((row) => !row.isPrincipal)} />}
      <PaymentsSection />
    </div>
  );
}
