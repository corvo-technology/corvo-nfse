"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { roadmap, type RoadmapSuggestion } from "@/lib/api";
import { useApiErrorText } from "@/lib/use-api-error";

export const TITLE_LIMITS = { min: 3, max: 80 };
export const DESCRIPTION_LIMITS = { min: 10, max: 1000 };

interface SuggestDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (suggestion: RoadmapSuggestion) => void;
}

/** "Sugerir funcionalidade": title and description in plain text; it enters as "under review". */
export function SuggestDialog({ open, onClose, onCreated }: SuggestDialogProps) {
  const t = useTranslations("Roadmap.dialog");
  const apiError = useApiErrorText();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const titleOk = title.trim().length >= TITLE_LIMITS.min && title.trim().length <= TITLE_LIMITS.max;
  const descriptionOk = description.trim().length >= DESCRIPTION_LIMITS.min && description.trim().length <= DESCRIPTION_LIMITS.max;

  const close = () => {
    onClose();
    setTitle(""); setDescription(""); setTouched(false); setError(null); setDone(false);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!titleOk || !descriptionOk || sending) return;
    setSending(true);
    setError(null);
    try {
      const created = await roadmap.suggest({ title: title.trim(), description: description.trim() });
      onCreated(created);
      setDone(true);
    } catch (e) {
      setError(apiError(e, t("failed")));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal open={open} onClose={close} title={t("title")}>
      {done ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="text-[14px] text-text-2">{t("success")}</p>
          <div className="flex justify-end"><Button onClick={close}>{t("close")}</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <p className="text-[13.5px] text-text-3">{t("intro")}</p>
          <Field label={t("titleLabel")} hint={t("titleHint")} error={touched && !titleOk ? t("titleInvalid") : undefined} required>
            {(control) => <input {...control} className="field" value={title} maxLength={TITLE_LIMITS.max + 20} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          <Field label={t("descriptionLabel")} hint={t("descriptionHint")} error={touched && !descriptionOk ? t("descriptionInvalid") : undefined} required>
            {(control) => <textarea {...control} className="field min-h-28" value={description} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
          {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
          <div className="flex justify-end gap-2.5">
            <Button variant="ghost" onClick={close}>{t("cancel")}</Button>
            <Button type="submit" loading={sending}>{sending ? t("sending") : t("submit")}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
