"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { workspaces } from "@/lib/api";
import { useApiErrorText } from "@/lib/use-api-error";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { LimitField, parseLimit } from "./limit-field";

export function LimitDialog({ workspace, onClose, onSaved }: { workspace: { id: string; name: string; used: number; monthlyLimit: number | null }; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("SharedPlan.limit");
  const tc = useTranslations("Common");
  const apiError = useApiErrorText();
  const [value, setValue] = useState(workspace.monthlyLimit == null ? "" : String(workspace.monthlyLimit));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const limit = parseLimit(value);
    if (!limit.ok) { setInvalid(true); return; }
    setBusy(true);
    setFailure(null);
    try {
      await workspaces.setLimit(workspace.id, limit.value);
      onSaved();
    } catch (cause) {
      setFailure(apiError(cause, t("saveFailed")));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={t("title", { name: workspace.name })}>
      <form noValidate className="flex flex-col gap-5" onSubmit={submit}>
        <p className="text-[14px] text-text-2">{t("used", { count: workspace.used })}</p>
        <LimitField label={t("label")} hint={t("changeHint")} error={invalid ? t("invalid") : undefined} value={value} onChange={(next) => { setValue(next); setInvalid(false); }} />
        {failure && <div role="alert" className="banner banner-danger">{failure}</div>}
        <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <Button variant="secondary" size="lg" onClick={onClose}>{tc("cancel")}</Button>
          <Button type="submit" variant="accent" size="lg" loading={busy}>{t("save")}</Button>
        </div>
      </form>
    </Modal>
  );
}
