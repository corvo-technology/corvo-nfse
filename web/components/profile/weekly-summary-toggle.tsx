"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { auth } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Toggle } from "@/components/ui/toggle";
import { useToast } from "@/components/ui/toast";

/** "Receber resumo semanal por e-mail": the person's own choice, on until they turn it off. */
export function WeeklySummaryToggle({ initial }: { initial: boolean }) {
  const t = useTranslations("Profile");
  const { refreshSession } = useAuth();
  const { error } = useToast();
  const [enabled, setEnabled] = useState(initial);
  const [saving, setSaving] = useState(false);

  async function change(next: boolean) {
    if (saving) return;
    setEnabled(next);
    setSaving(true);
    try {
      await auth.setWeeklySummary(next);
      await refreshSession();
    } catch {
      setEnabled(!next);
      error(t("weeklySummaryFailed"));
    } finally {
      setSaving(false);
    }
  }

  return <Toggle checked={enabled} onChange={(next) => void change(next)} disabled={saving} label={t("weeklySummaryLabel")} description={t("weeklySummaryHint")} />;
}
