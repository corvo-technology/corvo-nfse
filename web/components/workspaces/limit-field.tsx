"use client";

import { useTranslations } from "next-intl";
import { Field } from "@/components/ui/input";

export const LIMIT_MAX = 1_000_000;

/** What was typed as a monthly limit: empty is no limit (null), anything else must be a whole number above zero. */
export function parseLimit(text: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  const value = Number(trimmed);
  return /^\d+$/.test(trimmed) && value >= 1 && value <= LIMIT_MAX ? { ok: true, value } : { ok: false };
}

/** A small numeric field with the "notas" suffix. */
export function LimitField({ label, hint, error, value, onChange }: { label: string; hint: string; error?: string; value: string; onChange: (value: string) => void }) {
  const t = useTranslations("SharedPlan.limit");
  return (
    <Field label={label} hint={hint} error={error}>
      {(c) => (
        <span className="flex items-center gap-2.5">
          <input {...c} type="text" inputMode="numeric" autoComplete="off" maxLength={7} value={value} onChange={(event) => onChange(event.target.value)} className="field min-h-11 w-32!" />
          <span className="text-[14px] text-text-3">{t("suffix")}</span>
        </span>
      )}
    </Field>
  );
}
