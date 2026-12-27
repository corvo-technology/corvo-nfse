"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useApiErrorText } from "@/lib/use-api-error";
import type { PlatformRoadmapInput, PlatformRoadmapItem, PlatformRoadmapStatus } from "@/lib/platform-admin";

export const ROADMAP_STATUSES: PlatformRoadmapStatus[] = ["pending", "idea", "planned", "in_progress", "launched", "declined", "archived"];

export type RoadmapFormMode = "create" | "edit" | "approve";

interface RoadmapItemFormProps {
  mode: RoadmapFormMode;
  /** The item being edited or approved; absent when creating. */
  item?: PlatformRoadmapItem;
  onSubmit: (values: PlatformRoadmapInput) => Promise<void>;
  onCancel: () => void;
}

const inRange = (value: string, min: number, max: number) => value.trim().length >= min && value.trim().length <= max;

/**
 * Text of a roadmap item, in Portuguese (required) and English (optional). In "approve" mode the status is
 * fixed to "idea": saving edits the text and publishes the suggestion in one step.
 */
export function RoadmapItemForm({ mode, item, onSubmit, onCancel }: RoadmapItemFormProps) {
  const t = useTranslations("Admin.roadmap");
  const apiError = useApiErrorText();
  const [status, setStatus] = useState<PlatformRoadmapStatus>(mode === "approve" ? "idea" : item?.status ?? "idea");
  const [titlePt, setTitlePt] = useState(item?.titlePt ?? "");
  const [descriptionPt, setDescriptionPt] = useState(item?.descriptionPt ?? "");
  const [titleEn, setTitleEn] = useState(item?.titleEn ?? "");
  const [descriptionEn, setDescriptionEn] = useState(item?.descriptionEn ?? "");
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const titleOk = inRange(titlePt, 3, 80) && (titleEn.trim() === "" || inRange(titleEn, 3, 80));
  const descriptionOk = inRange(descriptionPt, 10, 1000) && (descriptionEn.trim() === "" || inRange(descriptionEn, 10, 1000));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!titleOk || !descriptionOk || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        status,
        titlePt: titlePt.trim(),
        descriptionPt: descriptionPt.trim(),
        // An empty English text clears it (null), so the English page falls back to Portuguese.
        titleEn: titleEn.trim() === "" ? null : titleEn.trim(),
        descriptionEn: descriptionEn.trim() === "" ? null : descriptionEn.trim(),
      });
    } catch (e) {
      setError(apiError(e, t("actionFailed")));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {mode === "approve" && <p className="text-[13.5px] text-text-3">{t("form.approveHint")}</p>}
      {mode !== "approve" && (
        <Field label={t("form.status")}>
          {(control) => (
            <Select {...control} value={status} onChange={(e) => setStatus(e.target.value as PlatformRoadmapStatus)}>
              {ROADMAP_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
            </Select>
          )}
        </Field>
      )}
      <Field label={t("form.titlePt")} error={touched && !inRange(titlePt, 3, 80) ? t("form.titleInvalid") : undefined} required>
        {(control) => <input {...control} className="field" value={titlePt} onChange={(e) => setTitlePt(e.target.value)} />}
      </Field>
      <Field label={t("form.descriptionPt")} error={touched && !inRange(descriptionPt, 10, 1000) ? t("form.descriptionInvalid") : undefined} required>
        {(control) => <textarea {...control} className="field min-h-24" value={descriptionPt} onChange={(e) => setDescriptionPt(e.target.value)} />}
      </Field>
      <Field label={t("form.titleEn")} optionalLabel={t("form.optional")} hint={t("form.enHint")} error={touched && titleEn.trim() !== "" && !inRange(titleEn, 3, 80) ? t("form.titleInvalid") : undefined}>
        {(control) => <input {...control} className="field" value={titleEn} onChange={(e) => setTitleEn(e.target.value)} />}
      </Field>
      <Field label={t("form.descriptionEn")} optionalLabel={t("form.optional")} error={touched && descriptionEn.trim() !== "" && !inRange(descriptionEn, 10, 1000) ? t("form.descriptionInvalid") : undefined}>
        {(control) => <textarea {...control} className="field min-h-24" value={descriptionEn} onChange={(e) => setDescriptionEn(e.target.value)} />}
      </Field>
      {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
      <div className="flex justify-end gap-2.5">
        <Button variant="ghost" onClick={onCancel}>{t("form.cancel")}</Button>
        <Button type="submit" loading={saving}>{saving ? t("form.saving") : t("form.save")}</Button>
      </div>
    </form>
  );
}
