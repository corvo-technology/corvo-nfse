"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApiErrorText } from "@/lib/use-api-error";
import { errorCodeKey } from "@/lib/api-errors";
import { newCreationKey, WORKSPACE_NAME_MAX, WORKSPACE_NAME_MIN } from "@/lib/workspaces";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

export function CreateWorkspaceDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("Workspace");
  const tc = useTranslations("Common");
  const apiError = useApiErrorText();
  const { createWorkspace, can } = useAuth();
  const [name, setName] = useState("");
  const [creationKey] = useState(newCreationKey);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [needsPlan, setNeedsPlan] = useState(false);
  const valid = name.trim().length >= WORKSPACE_NAME_MIN;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await createWorkspace(name.trim(), creationKey);
      onClose();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code && errorCodeKey(cause.code) === "workspace_plan_required") setNeedsPlan(true);
      else setFailure(apiError(cause, t("createFailed")));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={t("createTitle")}>
      {needsPlan ? (
        <div className="flex flex-col gap-4">
          <p role="alert" className="text-[13.5px] text-text-2">{t("planRequired")}</p>
          <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose}>{tc("close")}</Button>
            {can("billing.payments.view") && <Link href="/app/billing" className="btn btn-accent" onClick={onClose}>{t("seePlans")}</Link>}
          </div>
        </div>
      ) : (
        <form className="flex flex-col gap-5" onSubmit={submit}>
          <div className="flex flex-col gap-1.5 text-[13px] text-text-3">
            <p>{t("createHint")}</p>
            <p>{t("ownPlanHint")}</p>
          </div>
          <Field label={t("nameLabel")}>
            {(c) => (
              <input {...c} type="text" autoFocus required minLength={WORKSPACE_NAME_MIN} maxLength={WORKSPACE_NAME_MAX} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className="field" />
            )}
          </Field>
          {failure && <div role="alert" className="banner banner-danger">{failure}</div>}
          <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose}>{tc("cancel")}</Button>
            <Button type="submit" variant="accent" loading={busy} disabled={!valid}>{t("submit")}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
