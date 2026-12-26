"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ApiError, companies, tenantSettings, type TenantSettings } from "@/lib/api";
import { errorCodeKey } from "@/lib/api-errors";
import { useAuth } from "@/lib/auth";
import { readFlag, writeFlag } from "@/lib/onboarding-flags";
import { useOfficeMode } from "@/lib/use-office-mode";
import { useApiErrorText } from "@/lib/use-api-error";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/**
 * Onboarding question for accountants. Only for an admin of a workspace with no company yet, and only when the
 * installation offers the office mode (so with the operator switch off it is never shown).
 */
export function OfficeQuestion({ quiet = false }: { /** For a screen that already has its one green button. */ quiet?: boolean } = {}) {
  const { can, tenantId } = useAuth();
  const admin = can("settings.manage");
  const { settings, setSettings } = useOfficeMode(admin);
  const [empty, setEmpty] = useState(false);
  const [answered, setAnswered] = useState(false);

  useEffect(() => {
    if (!admin || !tenantId || !settings?.proxyModeAvailable || settings.proxyMode || readFlag(tenantId, "officeQuestionAnswered")) return;
    const abort = new AbortController();
    companies.list({ limit: 1 }, abort.signal).then((page) => { if (!abort.signal.aborted) setEmpty(page.items.length === 0); }).catch(() => {});
    return () => abort.abort();
  }, [admin, tenantId, settings]);

  if (!admin || !empty || answered || !settings?.proxyModeAvailable || settings.proxyMode) return null;
  return <OfficeQuestionCard quiet={quiet} onSettings={setSettings} onAnswered={() => { if (tenantId) writeFlag(tenantId, "officeQuestionAnswered"); setAnswered(true); }} onUnavailable={() => setAnswered(true)} />;
}

function OfficeQuestionCard({ quiet, onSettings, onAnswered, onUnavailable }: { quiet: boolean; onSettings: (settings: TenantSettings) => void; onAnswered: () => void; onUnavailable: () => void }) {
  const t = useTranslations("Office.question");
  const router = useRouter();
  const apiError = useApiErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function yes() {
    setBusy(true); setError(null);
    try {
      onSettings(await tenantSettings.update({ proxyMode: true }));
      onAnswered();
      router.push("/app/companies");
    } catch (cause) {
      // Not offered here after all: carry on with the normal onboarding, quietly. Not saved as an answer: it was never answered.
      if (cause instanceof ApiError && cause.status === 422 && cause.code && errorCodeKey(cause.code) === "proxy_mode_unavailable") { onUnavailable(); return; }
      setError(apiError(cause, t("failed")));
    } finally { setBusy(false); }
  }

  return (
    <Card data-testid="office-question" className="dash-in flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium text-text">{t("title")}</p>
        <p className="mt-0.5 text-[12.5px] text-text-3">{t("hint")}</p>
        {error && <p role="alert" className="mt-2 text-[12.5px] text-danger">{error}</p>}
      </div>
      <div className="flex gap-2">
        <Button variant={quiet ? "secondary" : "accent"} className={quiet ? "min-h-11" : undefined} loading={busy} onClick={() => void yes()}>{t("yes")}</Button>
        <Button variant={quiet ? "secondary" : undefined} disabled={busy} className={quiet ? "min-h-11" : undefined} onClick={onAnswered}>{t("no")}</Button>
      </div>
    </Card>
  );
}
