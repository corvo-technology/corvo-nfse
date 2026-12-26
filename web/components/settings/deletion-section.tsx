"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { deletion, type DeletionStatus, type DeletionTarget } from "@/lib/deletion";
import { formatBrl, formatDay, referrals, type ReferralSummary } from "@/lib/referrals";
import { useApiErrorText } from "@/lib/use-api-error";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";

/** Deleting the workspace (owner only) and the account, with the way back during the grace period. */
export function DeletionSection() {
  const t = useTranslations("Deletion");
  const locale = useLocale();
  const apiError = useApiErrorText();
  const { success, error } = useToast();
  const [status, setStatus] = useState<DeletionStatus | null>(null);
  const [open, setOpen] = useState<DeletionTarget | null>(null);
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Without the current state neither button is offered.
    deletion.status().then((next) => { if (!cancelled) setStatus(next); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  if (!status) return null;

  const undo = async (target: DeletionTarget) => {
    if (undoing) return;
    setUndoing(true);
    try {
      setStatus(await deletion.undo(target));
      success(t("undone"));
    } catch (cause) {
      error(apiError(cause, t("failed")));
    } finally {
      setUndoing(false);
    }
  };

  const card = (target: DeletionTarget) => {
    const account = target === "account";
    const scheduledAt = account ? status.account.scheduledAt : status.workspace.scheduledAt;
    // A workspace going away with the account is undone on the account.
    const byAccount = !account && status.account.scheduledAt !== null;
    return (
      <section
        aria-labelledby={`delete-${target}`}
        className="dash-in flex flex-col gap-3 rounded-[12px] border border-danger-border bg-danger-surface p-5 sm:flex-row sm:items-center"
      >
        <div className="flex flex-1 flex-col gap-1">
          <h2 id={`delete-${target}`} className="text-[14px] font-medium text-danger">{t(`${target}.title`)}</h2>
          {scheduledAt ? (
            <>
              <p role="status" className="text-[13px] text-text-2">{t(`${target}.scheduled`, { date: formatDay(scheduledAt, locale) })}</p>
              <p className="text-[13px] text-text-3">{t("undoNote")}</p>
              <p className="text-[13px]"><Link href="/app/invoices" className="text-accent underline underline-offset-2">{t("download")}</Link></p>
            </>
          ) : (
            <p className="text-[13px] text-text-3">{t(`${target}.description`, { days: status.days })}</p>
          )}
        </div>
        {scheduledAt ? (
          !byAccount && <Button variant="secondary" onClick={() => void undo(target)} loading={undoing} className="max-sm:w-full">{t(`${target}.undo`)}</Button>
        ) : (
          <Button variant="danger" onClick={() => setOpen(target)} className="max-sm:w-full">{t(`${target}.button`)}</Button>
        )}
      </section>
    );
  };

  return (
    <>
      {status.workspace.isOwner && card("workspace")}
      {card("account")}
      {open && <DeletionDialog target={open} status={status} onClose={() => setOpen(null)} onDone={(next) => { setStatus(next); setOpen(null); }} />}
    </>
  );
}

function DeletionDialog({ target, status, onClose, onDone }: {
  target: DeletionTarget;
  status: DeletionStatus;
  onClose: () => void;
  onDone: (next: DeletionStatus) => void;
}) {
  const t = useTranslations("Deletion");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const apiError = useApiErrorText();
  const referralsExist = useBillingEnabled();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"code" | "confirm" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [balance, setBalance] = useState<ReferralSummary["balance"] | null>(null);
  const account = target === "account";

  useEffect(() => {
    if (!account || !referralsExist) return;
    let cancelled = false;
    referrals.summary().then((summary) => { if (!cancelled) setBalance(summary.balance); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [account, referralsExist]);

  const sendCode = async () => {
    if (busy) return;
    setBusy("code");
    setFailure(null);
    try {
      setChallengeId((await deletion.sendCode(target)).challengeId);
    } catch (cause) {
      setFailure(apiError(cause, t("codeFailed")));
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !challengeId) return;
    setBusy("confirm");
    setFailure(null);
    try {
      onDone(await deletion.confirm(target, { name: name.trim(), challengeId, code }));
    } catch (cause) {
      setFailure(apiError(cause, t("failed")));
      setBusy(null);
    }
  };

  const unpaid = balance ? balance.availableCents + balance.pendingCents : 0;
  const ready = name.trim() === status.workspace.confirmName.trim() && challengeId !== null && code.length === 6;

  return (
    <Modal open onClose={() => { if (!busy) onClose(); }} title={t(`${target}.title`)}>
      <form onSubmit={confirm} className="ph-no-capture flex flex-col gap-4">
        <p className="text-[13.5px] text-text-2">{t(`${target}.what`, { days: status.days })}</p>
        {account && status.account.ownedWorkspaces.length > 0 && (
          <ul className="list-disc pl-5 text-[13.5px] text-text-2">
            {status.account.ownedWorkspaces.map((workspace, index) => <li key={index}>{workspace}</li>)}
          </ul>
        )}
        <p className="text-[13.5px] text-text-2">{t("now")}</p>
        <p className="rounded-[10px] border border-danger-border bg-danger-surface px-4 py-3 text-[13.5px] text-text">
          {t("downloadFirst")}{" "}
          <Link href="/app/invoices" className="text-accent underline underline-offset-2">{t("download")}</Link>
        </p>
        {unpaid > 0 && <p role="note" className="text-[13.5px] text-danger">{t("referralBalance", { amount: formatBrl(unpaid, locale) })}</p>}
        <Field label={t("nameLabel", { name: status.workspace.confirmName })}>
          {(control) => <Input {...control} value={name} autoComplete="off" required maxLength={120} onChange={(event) => setName(event.target.value)} />}
        </Field>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label={t("code")} hint={challengeId ? t("codeSent") : t("codeHint")} className="flex-1">
            {(control) => (
              <Input {...control} value={code} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
            )}
          </Field>
          <Button variant="secondary" onClick={sendCode} loading={busy === "code"} className="sm:mb-[22px]">
            {challengeId ? t("resendCode") : t("sendCode")}
          </Button>
        </div>
        {failure && <p role="alert" className="text-[13px] text-danger">{failure}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy !== null}>{tc("cancel")}</Button>
          <Button type="submit" variant="danger" loading={busy === "confirm"} disabled={!ready}>{t(`${target}.confirm`)}</Button>
        </div>
      </form>
    </Modal>
  );
}
