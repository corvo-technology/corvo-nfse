"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { companies } from "@/lib/api";
import { useApiErrorText } from "@/lib/use-api-error";
import type { Company } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";

/** Office mode, on the company page: the DPS series of the company. Apart from the certificate, so it does not depend on seeing certificates. */
export function CompanySeriesCard({ company, onChanged }: { company: Company; onChanged: (company: Company) => void }) {
  const t = useTranslations("Office.company");
  const apiError = useApiErrorText();
  const [series, setSeries] = useState(company.dpsSeries ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    setError(null); setSaved(false);
    if (!/^[1-9]\d{0,4}$/.test(series.trim())) { setError(t("seriesInvalid")); return; }
    setBusy(true);
    try {
      const next = await companies.setDpsSeries(company.id, series.trim());
      onChanged({ ...company, dpsSeries: next.series.replace(/^0+/, "") || next.series });
      setSaved(true);
    } catch (cause) { setError(apiError(cause, t("seriesFailed"))); }
    finally { setBusy(false); }
  }

  return (
    <Card data-testid="company-series-card" className="flex flex-col gap-2 p-5">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <Field label={t("series")} hint={t("seriesHint")} error={error ?? undefined} className="w-full max-w-[220px]">
          {(control) => <Input {...control} inputMode="numeric" value={series} onChange={(event) => setSeries(event.target.value)} />}
        </Field>
        <Button type="submit" loading={busy}>{t("seriesSave")}</Button>
      </form>
      {saved && <p role="status" className="text-[12.5px] text-text-3">{t("seriesSaved")}</p>}
    </Card>
  );
}
