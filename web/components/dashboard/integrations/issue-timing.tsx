"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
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
  const daysId = useId();
  const parsed = later ? parseIssueDays(days) : 0;
  const invalid = parsed === null;
  const today = new Date();
  const goesOut = parsed === null ? null : new Date(today.getTime() + parsed * 86_400_000);
  const options = [
    { value: false, label: t("now"), hint: t("nowHint") },
    { value: true, label: t("later"), hint: t("laterHint") },
  ];

  return (
    <fieldset className="min-w-0 border-0 p-0" disabled={disabled}>
      <legend className="mb-4 font-medium text-text">{t("title")}</legend>
      <div className="flex flex-col gap-3">
        {options.map((option) => (
          // The global border color is unlayered, so these borders need to be important.
          <div key={String(option.value)} className="rounded-[10px] border !border-border-strong has-[input[type=radio]:checked]:!border-accent has-[input[type=radio]:checked]:bg-accent-surface">
            <label className="flex min-h-11 cursor-pointer items-start gap-3 p-4">
              <input type="radio" name="issue-timing" className="h-5 w-5 flex-none accent-accent" checked={later === option.value} onChange={() => onLaterChange(option.value)} aria-labelledby={`timing-${option.value}`} aria-describedby={`timing-${option.value}-hint`} />
              <span className="flex flex-col gap-1">
                <span id={`timing-${option.value}`} className="text-[15px] font-medium leading-5 text-text">{option.label}</span>
                <span id={`timing-${option.value}-hint`} className="text-[13.5px] leading-snug text-text-2">{option.hint}</span>
              </span>
            </label>
            {option.value && later && (
              // Outside the radio's label, lined up with its text: a label may hold only one control.
              <div className="flex flex-col gap-1.5 pb-4 pl-12 pr-3 sm:pr-4">
                <div className="flex items-center gap-2 sm:gap-3">
                  <Input id={daysId} className="h-12 !w-[72px] flex-none !border-border-strong text-center aria-[invalid=true]:!border-danger" inputMode="numeric" autoComplete="off" value={days} onChange={(event) => onDaysChange(event.target.value)} aria-invalid={invalid || undefined} aria-describedby={`${daysId}-note`} />
                  <label htmlFor={daysId} className="flex min-h-11 items-center text-[14px] leading-snug text-text">{t("daysLabel")}</label>
                </div>
                <p id={`${daysId}-note`} className={invalid ? "text-[12.5px] text-danger" : "text-[12.5px] text-text-3"}>{invalid ? t("daysError") : t("daysHint")}</p>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-col gap-1">
        {later && goesOut && <p aria-live="polite" className="text-[14.5px] text-text">{t("example", { paid: formatIssueDay(today, locale), out: formatIssueDay(goesOut, locale) })}</p>}
        <p className="text-[13px] text-text-3">{t("nextSales")}</p>
      </div>
    </fieldset>
  );
}
