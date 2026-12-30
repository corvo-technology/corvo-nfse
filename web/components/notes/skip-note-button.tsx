"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { invoices } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useApiErrorText } from "@/lib/use-api-error";

interface SkipNoteButtonProps {
  invoiceId: string;
  /** The customer, so each row's button has its own name. */
  name: string;
  onSkipped: () => void;
  className?: string;
}

/** "Não emitir" on a scheduled note: the usual cancellation of a queued note, after a short confirmation. */
export function SkipNoteButton({ invoiceId, name, onSkipped, className }: SkipNoteButtonProps) {
  const t = useTranslations("Notes.skip");
  const apiError = useApiErrorText();
  const { success, error: toastError } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function skip() {
    setBusy(true);
    try {
      const updated = await invoices.cancel(invoiceId, { reason: "other" });
      // It may have started going out between the list and the click.
      if (updated.status === "cancelled") success(t("done"));
      else toastError(t("late"));
      setOpen(false);
      onSkipped();
    } catch (cause) {
      toastError(apiError(cause, t("failed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={cn("inline-flex min-h-11 items-center text-[14px] font-medium text-text-2 hover:text-danger", className)} aria-label={t("actionLabel", { name })} onClick={() => setOpen(true)}>
        {t("action")}
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title={t("title")}>
          <div className="flex flex-col gap-4">
            <p className="text-sm text-text-3">{t("body")}</p>
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setOpen(false)}>{t("keep")}</Button>
              <Button variant="danger" loading={busy} onClick={() => void skip()}>{t("action")}</Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
