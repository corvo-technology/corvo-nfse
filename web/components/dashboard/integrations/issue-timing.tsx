"use client";

import { useLocale, useTranslations } from "next-intl";
import { Field, Input } from "@/components/ui/input";
import { formatIssueDay } from "@/lib/invoice-schedule";

export const MAX_ISSUE_AFTER_DAYS = 30;
export const SUGGESTED_ISSUE_AFTER_DAYS = 7;

/** The number typed, when it is a whole number of days the rule accepts. */
export function parseIssueDays(text: string): number | null {
  const value = /^\d+$/.test(text.trim()) ? Number(text.trim()) : 0;
  return value >= 1 && value <= MAX_ISSUE_AFTER_DAYS ? value : null;
}

interface IssueTimingProps {
  later: boolean;
  days: string;
  onLaterChange: (later: boolean) => void;
  onDaysChange: (days: string) => void;
  disabled?: boolean;
}

/** "Quando emitir a nota": at the payment or some days later, with an example dated from today. */
export function IssueTiming({ later, days, onLaterChange, onDaysChange, disabled }: IssueTimingProps) {
  const t = useTranslations("Integrations.detail.settings.timing");
  const locale = useLocale();
  const parsed = later ? parseIssueDays(days) : 0;
  const today = new Date();
  const goesOut = parsed === null ? null : new Date(today.getTime() + parsed * 86_400_000);
  const options = [
    { value: false, label: t("now"), hint: t("nowHint") },
    { value: true, label: t("later"), hint: t("laterHint") },
  ];

  return (
    <fieldset className="flex flex-col gap-2 border-0 p-0" disabled={disabled}>
      <legend className="mb-2 text-[13.5px] font-medium text-text">{t("title")}</legend>
      {options.map((option) => (
        <label key={String(option.value)} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border border-border px-3 py-2.5 has-[:checked]:border-accent-border has-[:checked]:bg-accent-surface">
          <input type="radio" name="issue-timing" className="mt-0.5 h-4 w-4 flex-none accent-accent" checked={later === option.value} onChange={() => onLaterChange(option.value)} aria-labelledby={`timing-${option.value}`} aria-describedby={`timing-${option.value}-hint`} />
          <span className="flex flex-col gap-0.5">
            <span id={`timing-${option.value}`} className="text-[13.5px] leading-tight text-text">{option.label}</span>
            <span id={`timing-${option.value}-hint`} className="text-[12px] leading-tight text-text-4">{option.hint}</span>
          </span>
        </label>
      ))}
      {later && (
        <Field label={t("daysLabel")} hint={t("daysHint")} error={parsed === null ? t("daysError") : undefined} className="max-w-[16rem]">
          {(control) => <Input {...control} inputMode="numeric" autoComplete="off" value={days} onChange={(event) => onDaysChange(event.target.value)} />}
        </Field>
      )}
      <div className="flex flex-col gap-0.5 text-[12.5px] text-text-3">
        {goesOut && <p aria-live="polite">{t("example", { paid: formatIssueDay(today, locale), out: formatIssueDay(goesOut, locale) })}</p>}
        <p>{t("nextSales")}</p>
      </div>
    </fieldset>
  );
}
