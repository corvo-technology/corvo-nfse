"use client";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { companies } from "@/lib/api";
import { maskCurrency, parseCurrency } from "@/lib/masks";
import { toMoneyText } from "@/lib/nfe-form";
import {
  barPercent,
  STATUS_TONE,
  type MeiLimitApplicable,
} from "@/lib/mei-limit";
import { useApiErrorText } from "@/lib/use-api-error";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";

const BAR_TONE = {
  ok: "bg-accent",
  warn: "bg-warn",
  danger: "bg-danger",
} as const;
const TEXT_TONE = {
  ok: "text-accent",
  warn: "text-warn",
  danger: "text-danger",
} as const;

/** How much of the MEI yearly limit is used. Shown only for a MEI company; the API says `applicable: false` for the others. */
export function MeiLimitCard({
  companyId,
  canManage,
}: {
  companyId: string;
  canManage: boolean;
}) {
  const t = useTranslations("MeiLimit.card");
  const locale = useLocale();
  const apiError = useApiErrorText();
  const [year] = useState(() => new Date().getFullYear());
  const [data, setData] = useState<MeiLimitApplicable | null>(null);
  const [manual, setManual] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    companies
      .meiLimit(companyId, year, abort.signal)
      .then((value) => {
        if (value.applicable) {
          setData(value);
          setManual(
            value.revenue.manual > 0 ? toMoneyText(value.revenue.manual) : "",
          );
        }
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [companyId, year]);

  if (!data) return null;
  const formatter = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", {
    style: "currency",
    currency: "BRL",
  });
  const money = (value: number) => formatter.format(value);
  const tone = STATUS_TONE[data.status];
  const fill = barPercent(data.percentUsed);
  const percent = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", {
    maximumFractionDigits: 1,
  }).format(data.percentUsed);

  async function save() {
    setError(null);
    setSaved(false);
    const amount = manual.trim() ? parseCurrency(manual) : 0;
    if (!Number.isFinite(amount) || amount < 0)
      return setError(t("manual.invalid"));
    setSaving(true);
    try {
      const next = await companies.setMeiManualRevenue(
        companyId,
        year,
        Math.round(amount * 100) / 100,
      );
      if (next.applicable) {
        setData(next);
        setManual(
          next.revenue.manual > 0 ? toMoneyText(next.revenue.manual) : "",
        );
      }
      setSaved(true);
    } catch (cause) {
      setError(apiError(cause, t("manual.failed")));
    } finally {
      setSaving(false);
    }
  }

  const rows = [
    ["corvo", data.revenue.corvo],
    ["portal", data.revenue.portal],
    ["manual", data.revenue.manual],
  ] as const;
  return (
    <Card className="flex flex-col gap-4 p-5" data-testid="mei-limit-card">
      <div>
        <h2 className="text-base font-medium">
          {t("title", { year: data.year })}
        </h2>
        <p className="mt-1 text-sm text-text-3">{t("hint")}</p>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-mono text-sm tabular-nums">
            {t("used", {
              used: money(data.revenue.total),
              limit: money(data.limit),
            })}
          </p>
          <p
            className={`text-sm font-medium ${TEXT_TONE[tone]}`}
            data-testid="mei-limit-status"
          >
            {t(`status.${data.status}`)}
          </p>
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(fill)}
          aria-label={t("barLabel")}
          className="h-2 overflow-hidden rounded-full bg-track"
        >
          <div
            data-testid="mei-limit-bar"
            className={`h-full rounded-full transition-[width] duration-500 ${BAR_TONE[tone]}`}
            style={{ width: `${fill}%` }}
          />
        </div>
        <p className="text-[12.5px] text-text-3">
          {t("percentRemaining", { percent, remaining: money(data.remaining) })}
        </p>
      </div>
      <dl className="flex flex-col gap-1.5 border-t border-border pt-4 text-sm">
        {rows.map(([key, value]) => (
          <div key={key} className="flex items-baseline justify-between gap-3">
            <dt className="text-text-3">{t(`breakdown.${key}`)}</dt>
            <dd className="font-mono tabular-nums">{money(value)}</dd>
          </div>
        ))}
      </dl>
      {data.proportional && (
        <p role="note" className="text-[12.5px] text-text-3">
          {data.openingDate
            ? t("proportional", {
                date: new Intl.DateTimeFormat(
                  locale === "pt" ? "pt-BR" : "en-US",
                  { timeZone: "UTC" },
                ).format(new Date(`${data.openingDate}T00:00:00Z`)),
                limit: money(data.limit),
              })
            : t("proportionalNoDate", { limit: money(data.limit) })}
        </p>
      )}
      <p className="text-[12.5px] text-text-3">
        {t("tolerance", { limit: money(data.toleranceLimit) })}
      </p>
      <p className="text-[12.5px] text-text-3">{t("note")}</p>
      {canManage && (
        <form
          className="flex flex-col gap-3 border-t border-border pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Field
            label={t("manual.label")}
            hint={t("manual.hint")}
            error={error ?? undefined}
            className="w-full max-w-xs"
          >
            {(control) => (
              <Input
                {...control}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0,00"
                value={manual}
                onChange={(event) => {
                  setManual(maskCurrency(event.target.value));
                  setSaved(false);
                }}
              />
            )}
          </Field>
          <div className="flex items-center gap-3">
            <Button type="submit" loading={saving}>
              {t("manual.save")}
            </Button>
            {saved && (
              <p role="status" className="text-sm text-text-3">
                {t("manual.saved")}
              </p>
            )}
          </div>
        </form>
      )}
    </Card>
  );
}
