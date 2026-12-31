"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { deletion, type DeletionStatus, type DeletionTarget } from "@/lib/deletion";
import { formatBrl, formatDay, referrals, type ReferralSummary } from "@/lib/referrals";
import { useApiErrorText } from "@/lib/use-api-error";
import { matchesWorkspaceName } from "@/lib/workspaces";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";

/** The last code e-mailed for a deletion: it is the only one that works. */
type SentCode = { challengeId: string; resendAt: number };

/** Deleting the workspace (owner only) or the account, with the way back during the grace period. */
export function DeletionSection({ target: shown }: { target: DeletionTarget }) {
  const t = useTranslations("Deletion");
  const locale = useLocale();
  const apiError = useApiErrorText();
  const { success, error } = useToast();
  const [status, setStatus] = useState<DeletionStatus | null>(null);
  const [open, setOpen] = useState<DeletionTarget | null>(null);
  const [undoing, setUndoing] = useState(false);
  // Kept here so that closing the dialog does not lose the code nor the wait to resend it.
  const [codes, setCodes] = useState<Partial<Record<DeletionTarget, SentCode>>>({});
  const { session } = useAuth();
  const workspaceName = session?.availableTenants.find((item) => item.tenantId === session.activeTenantId)?.establishmentName;
  const latest = useRef(0);

  // Without the current state neither button is offered. Only the newest answer counts.
  const load = useCallback(() => {
    const request = ++latest.current;
    deletion.status().then((next) => { if (latest.current === request) setStatus(next); }).catch(() => undefined);
  }, []);
  const replace = (next: DeletionStatus) => { latest.current++; setStatus(next); };

  // The name to type is the current one: asked again when the workspace is renamed.
  useEffect(() => { load(); }, [load, workspaceName]);

  if (!status) return null;

  const undo = async (target: DeletionTarget) => {
    if (undoing) return;
    setUndoing(true);
    try {
      replace(await deletion.undo(target));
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
          <Button variant="danger" onClick={() => { setOpen(target); load(); }} className="max-sm:w-full">{t(`${target}.button`)}</Button>
        )}
      </section>
    );
  };

  return (
    <>
      {(shown === "account" || status.workspace.isOwner) && card(shown)}
      {open && (
        <DeletionDialog
          target={open}
          status={status}
          sent={codes[open]}
          onSent={(sent) => setCodes((current) => ({ ...current, [open]: sent }))}
          onClose={() => setOpen(null)}
          onDone={(next) => { replace(next); setCodes({}); setOpen(null); }}
        />
      )}
    </>
  );
}

/** Whole seconds left until `at`, counting down to zero. */
function useSecondsUntil(at: number): number {
  const [now, setNow] = useState(() => Date.now());
  const seconds = Math.max(Math.ceil((at - now) / 1000), 0);
  useEffect(() => {
    if (at <= Date.now()) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [at]);
  return seconds;
}

function DeletionDialog({ target, status, sent, onSent, onClose, onDone }: {
  target: DeletionTarget;
  status: DeletionStatus;
  sent: SentCode | undefined;
  onSent: (sent: SentCode) => void;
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
  const challengeId = sent?.challengeId ?? null;
  const wait = useSecondsUntil(sent?.resendAt ?? 0);
  const reasonId = useId();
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
    if (busy || wait > 0) return;
    setBusy("code");
    setFailure(null);
    try {
      const issued = await deletion.sendCode(target);
      onSent({ challengeId: issued.challengeId, resendAt: Date.parse(issued.resendAvailableAt) });
      // What was typed belongs to the previous code.
      setCode("");
    } catch (cause) {
      setFailure(apiError(cause, t("codeFailed")));
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !challengeId || missing) return;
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
  // What still keeps the button off, in the order the form is filled in.
  const missing = !name.trim()
    ? "needName"
    : !matchesWorkspaceName(name, status.workspace.confirmName)
      ? "nameMismatch"
      : !challengeId
        ? "needCode"
        : code.length < 6
          ? "needDigits"
          : null;
  const nameReason = missing === "needName" || missing === "nameMismatch";
  const describedBy = (...ids: Array<string | false | undefined>) => ids.filter(Boolean).join(" ") || undefined;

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
          {(control) => (
            <Input {...control} value={name} autoComplete="off" required maxLength={120} onChange={(event) => setName(event.target.value)}
              aria-describedby={describedBy(control["aria-describedby"], nameReason && reasonId)}
              aria-invalid={missing === "nameMismatch" || undefined} />
          )}
        </Field>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label={t("code")} hint={challengeId ? t("codeSent") : t("codeHint")} className="flex-1">
            {(control) => (
              <Input {...control} value={code} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                aria-describedby={describedBy(control["aria-describedby"], missing !== null && !nameReason && reasonId)} />
            )}
          </Field>
          <Button variant="secondary" onClick={sendCode} loading={busy === "code"} disabled={wait > 0} className="sm:mb-[22px]">
            {wait > 0 ? t("resendIn", { seconds: wait }) : challengeId ? t("resendCode") : t("sendCode")}
          </Button>
        </div>
        {failure && <p role="alert" className="text-[13px] text-danger">{failure}</p>}
        {missing && <p id={reasonId} aria-live="polite" className="text-[12.5px] text-text-3 sm:text-right">{t(missing)}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy !== null}>{tc("cancel")}</Button>
          <Button type="submit" variant="danger" loading={busy === "confirm"} disabled={missing !== null} aria-describedby={missing ? reasonId : undefined}>{t(`${target}.confirm`)}</Button>
        </div>
      </form>
    </Modal>
  );
}
