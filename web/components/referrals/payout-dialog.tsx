"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { formatBrl, referrals, type ReferralSummary } from "@/lib/referrals";
import { useApiErrorText } from "@/lib/use-api-error";

/** "Pedir saque": the whole available balance; the e-mailed code only for a new or changed key. */
export function PayoutDialog({
  summary,
  termsHref,
  onClose,
  onRequested,
}: {
  summary: ReferralSummary;
  termsHref: string;
  onClose: () => void;
  onRequested: () => void;
}) {
  const t = useTranslations("Referrals.payout");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const apiError = useApiErrorText();
  const [changing, setChanging] = useState(!summary.pixKeyMask);
  const [pixKey, setPixKey] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"code" | "confirm" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One key per open dialog: a double click or a retry asks for the same payout.
  const [requestKey] = useState(() => crypto.randomUUID());
  // With the program off there is no link to copy, so the new terms are accepted here.
  const acceptsHere = !summary.rules.enabled && !summary.termsAccepted;

  const sendCode = async () => {
    setBusy("code");
    setError(null);
    try {
      setChallengeId((await referrals.sendPixKeyCode(pixKey.trim())).challengeId);
    } catch (cause) {
      setError(apiError(cause, t("codeFailed")));
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy("confirm");
    setError(null);
    try {
      await referrals.requestPayout(
        {
          ...(changing ? { pixKey: pixKey.trim(), ...(challengeId ? { challengeId, code } : {}) } : {}),
          ...(acceptsHere ? { termsVersion: summary.rules.termsVersion } : {}),
        },
        requestKey,
      );
      onRequested();
    } catch (cause) {
      setError(apiError(cause, t("failed")));
    } finally {
      setBusy(null);
    }
  };

  // A request on its way keeps the dialog open, so its answer is seen.
  return (
    <Modal open onClose={() => { if (!busy) onClose(); }} title={t("title")}>
      <form onSubmit={confirm} className="ph-no-capture flex flex-col gap-4">
        <p className="text-[13.5px] text-text-2">{t("wholeBalance")}</p>
        <div className="rounded-[10px] border border-accent-border bg-accent-surface px-4 py-3">
          <p className="text-[12.5px] text-text-3">{t("youReceive")}</p>
          <p className="mt-1 text-[28px] font-semibold tracking-tight text-accent">{formatBrl(summary.balance.availableCents, locale)}</p>
        </div>
        {changing ? (
          <>
            <Field label={t("pixKey")} hint={t("pixKeyHint")}>
              {(control) => (
                <Input {...control} value={pixKey} autoComplete="off" required maxLength={100}
                  onChange={(event) => { setPixKey(event.target.value); setChallengeId(null); setCode(""); }} />
              )}
            </Field>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Field label={t("code")} hint={challengeId ? t("codeSent") : t("codeHint")} className="flex-1">
                {(control) => (
                  <Input {...control} value={code} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
                )}
              </Field>
              <Button variant="secondary" onClick={sendCode} loading={busy === "code"} disabled={!pixKey.trim()} className="sm:mb-[22px]">
                {challengeId ? t("resendCode") : t("sendCode")}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-3 text-[13.5px]">
            <p>
              <span className="text-text-3">{t("pixKey")}: </span>
              <span className="font-mono">{summary.pixKeyMask}</span>
            </p>
            <Button variant="ghost" size="sm" onClick={() => setChanging(true)}>{t("changeKey")}</Button>
          </div>
        )}
        <p className="text-[13px] text-text-3">{t("manual")}</p>
        {acceptsHere && (
          <p className="text-[12.5px] text-text-3">
            {t.rich("acceptTerms", {
              terms: (chunks) => <a href={termsHref} target="_blank" rel="noopener" className="text-accent underline underline-offset-2">{chunks}</a>,
            })}
          </p>
        )}
        {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy !== null}>{tc("cancel")}</Button>
          <Button type="submit" variant="accent" loading={busy === "confirm"} disabled={changing && (!challengeId || code.length !== 6)}>
            {t("confirm")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
