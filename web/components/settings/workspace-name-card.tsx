"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { useApiErrorText } from "@/lib/use-api-error";
import { WORKSPACE_NAME_MAX, WORKSPACE_NAME_MIN } from "@/lib/workspaces";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";

export function WorkspaceNameCard() {
  const t = useTranslations("Workspace");
  const apiError = useApiErrorText();
  const { session, renameWorkspace } = useAuth();
  const { success, error } = useToast();
  const saved = session?.availableTenants.find((item) => item.tenantId === session.activeTenantId)?.establishmentName ?? "";
  const [name, setName] = useState(saved);
  const [busy, setBusy] = useState(false);
  const value = name.trim();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || value.length < WORKSPACE_NAME_MIN || value === saved) return;
    setBusy(true);
    try {
      await renameWorkspace(value);
      success(t("saved"));
    } catch (cause) {
      error(apiError(cause, t("renameFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="workspace" aria-labelledby="workspace-title" className="dash-in flex scroll-mt-20 flex-col gap-4 rounded-[12px] border border-border p-5">
      <div className="flex flex-col gap-1">
        <h2 id="workspace-title" className="text-[14px] font-medium text-text">{t("cardTitle")}</h2>
        <p className="text-[13px] text-text-3">{t("cardSubtitle")}</p>
      </div>
      <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={submit}>
        <div className="flex-1">
          <Field label={t("nameLabel")}>
            {(c) => <input {...c} type="text" required minLength={WORKSPACE_NAME_MIN} maxLength={WORKSPACE_NAME_MAX} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className="field" />}
          </Field>
        </div>
        <Button type="submit" variant="secondary" loading={busy} disabled={value.length < WORKSPACE_NAME_MIN || value === saved}>{t("save")}</Button>
      </form>
    </section>
  );
}
