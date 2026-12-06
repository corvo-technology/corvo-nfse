"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { tenantSettings, type TenantSettings } from "@/lib/api";
import { useApiErrorText } from "@/lib/use-api-error";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/toggle";

/** Settings, admins only: the office-mode switch and the DPS series new companies start with. */
export function OfficeModeCard({ settings, onChange }: { settings: TenantSettings; onChange: (settings: TenantSettings) => void }) {
  const t = useTranslations("Office.settings");
  const apiError = useApiErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [series, setSeries] = useState(settings.defaultDpsSeries ?? "");
  const [seriesBusy, setSeriesBusy] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);
  const [seriesSaved, setSeriesSaved] = useState(false);

  async function toggle(next: boolean) {
    setBusy(true); setError(null);
    try { onChange(await tenantSettings.update({ proxyMode: next })); }
    catch (cause) { setError(apiError(cause, t("failed"))); }
    finally { setBusy(false); }
  }

  async function saveSeries() {
    setSeriesError(null); setSeriesSaved(false);
    const value = series.trim();
    if (value && !/^[1-9]\d{0,4}$/.test(value)) { setSeriesError(t("seriesInvalid")); return; }
    setSeriesBusy(true);
    try { onChange(await tenantSettings.update({ defaultDpsSeries: value || null })); setSeriesSaved(true); }
    catch (cause) { setSeriesError(apiError(cause, t("seriesInvalid"))); }
    finally { setSeriesBusy(false); }
  }

  return (
    <section aria-labelledby="office-title" data-testid="office-mode-card" className="dash-in flex flex-col gap-4 rounded-[12px] border border-border p-5">
      <div className="flex flex-col gap-1">
        <h2 id="office-title" className="text-[14px] font-medium text-text">{t("title")}</h2>
        <p className="text-[13px] text-text-3">{t("subtitle")}</p>
      </div>
      <Toggle checked={settings.proxyMode} disabled={busy} onChange={(next) => void toggle(next)} label={t("switch")} description={t("switchHint")} />
      {error && <p role="alert" className="banner banner-danger">{error}</p>}
      {settings.proxyMode && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void saveSeries(); }}>
          <Field label={t("series")} hint={t("seriesHint", { series: settings.effectiveDefaultDpsSeries })} error={seriesError ?? undefined} className="w-full max-w-[260px]">
            {(control) => <Input {...control} inputMode="numeric" placeholder={settings.effectiveDefaultDpsSeries} value={series} onChange={(event) => setSeries(event.target.value)} />}
          </Field>
          <Button type="submit" loading={seriesBusy}>{t("seriesSave")}</Button>
          {seriesSaved && <p role="status" className="basis-full text-[12.5px] text-text-3">{t("seriesSaved")}</p>}
        </form>
      )}
    </section>
  );
}
