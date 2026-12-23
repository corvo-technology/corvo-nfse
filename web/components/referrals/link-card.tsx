"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { referralLink, referrals } from "@/lib/referrals";
import { useApiErrorText } from "@/lib/use-api-error";

/**
 * Writes to the clipboard a text that is still being fetched. Safari only allows a clipboard write
 * started by the click itself, so the pending text is handed over as a promise where it can be.
 */
async function copyWhenReady(text: Promise<string>): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
      // Handled by the caller through `text`; this only keeps the browser from reporting it twice.
      blob.catch(() => {});
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return true;
    }
  } catch {
    // Fall through: some browsers refuse a promise here but accept the text.
  }
  try {
    await navigator.clipboard.writeText(await text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The "copy my link" block. Copying is the acceptance of the terms: the first click records it on
 * the server and only then is there a link to show and copy. If recording fails, nothing is copied.
 */
export function ReferralLinkCard({
  code,
  termsVersion,
  termsHref,
  onAccepted,
  busy: waiting = false,
  onSignedOut,
  shortPlaceholder = false,
}: {
  code: string | null;
  termsVersion: string;
  termsHref: string;
  onAccepted?: (code: string) => void;
  /** Still finding out who is looking: the button waits. */
  busy?: boolean;
  /** Given when nobody is signed in: copying first takes the person to sign up. */
  onSignedOut?: () => void;
  /** For a narrow card, where the full placeholder would be cut off. */
  shortPlaceholder?: boolean;
}) {
  const t = useTranslations("ReferralLink");
  const apiError = useApiErrorText();
  const [accepted, setAccepted] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = code ?? accepted;

  const copy = async () => {
    if (busy) return;
    if (onSignedOut) return onSignedOut();
    setBusy(true);
    setError(null);
    setCopied(false);
    const pending = current
      ? Promise.resolve(current)
      : referrals.acceptAndGetCode(termsVersion).then((result) => result.code);
    const link = pending.then(referralLink);
    const wrote = copyWhenReady(link);
    try {
      const value = await pending;
      setAccepted(value);
      onAccepted?.(value);
      if (await wrote) setCopied(true);
      else setError(t("copyFailed"));
    } catch (cause) {
      setError(apiError(cause, t("acceptFailed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          readOnly
          aria-label={t("fieldLabel")}
          className="field min-w-0 flex-1 font-mono text-[13px]"
          value={current ? referralLink(current) : ""}
          placeholder={t(shortPlaceholder ? "placeholderShort" : "placeholder")}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button variant="accent" size="lg" onClick={copy} loading={busy} disabled={waiting} className="flex-none">
          {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
          {copied ? t("copied") : t("copy")}
        </Button>
      </div>
      <p className="text-[12.5px] text-text-3">
        {t.rich("consent", {
          terms: (chunks) => (
            <a href={termsHref} target="_blank" rel="noopener" className="text-accent underline underline-offset-2">
              {chunks}
            </a>
          ),
        })}
      </p>
      <p role="status" className="sr-only">{copied ? t("copied") : ""}</p>
      {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
    </div>
  );
}
