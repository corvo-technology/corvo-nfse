"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import posthog from "posthog-js";
import { calculateNfeTaxes, type NfeItemInput, type NfeKind, type TaxPreview, type TaxPreviewWarning } from "@/lib/nfe";
import { ApiError } from "@/lib/api";
import { apiErrorMessage, errorCodeKey } from "@/lib/api-errors";
import { useAuth } from "@/lib/auth";
import { MeiLimitNotice } from "@/components/companies/mei-limit-notice";
import { isMeiWarningCode } from "@/lib/mei-limit";

const posthogConfigured = Boolean(process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN && process.env.NEXT_PUBLIC_POSTHOG_HOST);

interface TaxCalculationInput {
  type: NfeKind;
  companyId: string;
  /** The items as they would be sent; the calculation is only offered when every one of them is complete. */
  items: NfeItemInput[];
  recipient?: { indIeDest?: 1 | 2 | 9; state?: string };
}

const filled = (value: string | undefined) => (value ?? "").trim() !== "";
/** Only a note that could be issued is worth a calculation: no half-typed NCM or empty price. */
const itemReady = (item: NfeItemInput) => filled(item.description) && /^\d{8}$/.test(item.ncm) && /^\d{4}$/.test(item.cfop) && item.quantity > 0 && item.unitPrice > 0;

/** The warning as `{code, message}`: a plain text has no code. */
const warningParts = (warning: TaxPreviewWarning) => (typeof warning === "string" ? { code: "", message: warning } : { code: warning.code ?? "", message: warning.message ?? "" });

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/**
 * The tax estimate of a NF-e or NFC-e, asked for on click (like the NFS-e screen), never while typing.
 * The answer belongs to the content it was asked for: when the form changes after it, `stale` is true.
 * A failure never blocks the emission.
 */
export function useTaxCalculation({ type, companyId, items, recipient }: TaxCalculationInput) {
  const t = useTranslations("Nfe.form.summary");
  const te = useTranslations("ApiErrors");
  const { fiscalEnvironment } = useAuth();
  const [result, setResult] = useState<{ payload: string; data: TaxPreview } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The credit rate is missing: the person fixes it in the company settings (the emission stays possible).
  const [pcredMissing, setPcredMissing] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const inFlight = useRef(false);

  const ready = filled(companyId) && items.length > 0 && items.every(itemReady);
  // One text for what is on the screen: it tells whether the answer is still about it.
  const payload = useMemo(() => JSON.stringify({ type, companyId, items, ...(recipient ? { recipient } : {}) }), [type, companyId, items, recipient]);

  async function calculate() {
    if (inFlight.current || !ready) return;
    inFlight.current = true;
    setCalculating(true);
    setError(null);
    setPcredMissing(false);
    try {
      const data = await calculateNfeTaxes(JSON.parse(payload));
      if (posthogConfigured) posthog.capture("nfe_taxes_calculated", { type, fiscal_environment: fiscalEnvironment, items: items.length });
      setResult({ payload, data });
    } catch (cause) {
      setResult(null);
      setPcredMissing(cause instanceof ApiError && [...(cause.details ?? []).map((item) => item.code), cause.code].some((code) => typeof code === "string" && errorCodeKey(code) === "pcred_sn_required"));
      setError(cause instanceof ApiError && cause.status === 503 ? t("unavailable") : apiErrorMessage(cause, (key) => te.has(key), (key) => te(key), t("failed")));
    } finally { inFlight.current = false; setCalculating(false); }
  }

  return { ready, calculating, error, pcredMissing, companyId, result: result?.data ?? null, stale: result !== null && result.payload !== payload, calculate };
}

export type TaxCalculation = ReturnType<typeof useTaxCalculation>;

/** The estimate below the buttons of the summary: per item, then the totals, then the warnings. */
export function TaxResults({ calculation, items }: { calculation: TaxCalculation; items: NfeItemInput[] }) {
  const t = useTranslations("Nfe.form.taxPreview");
  const ts = useTranslations("Nfe.form.summary");
  const te = useTranslations("ApiErrors");
  const locale = useLocale();
  const money = (value: unknown) => new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { style: "currency", currency: "BRL" }).format(num(value) ?? 0);
  const percent = (value: unknown) => `${new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { maximumFractionDigits: 2 }).format(num(value) ?? 0)}%`;
  const { error, result, stale, pcredMissing, companyId } = calculation;
  if (!error && !result) return null;
  return (
    <div data-testid="tax-preview" className="flex flex-col gap-3">
      {error && <p role="alert" className="text-[12.5px] text-danger">{error}{pcredMissing && companyId && <> <Link href={`/app/companies/${companyId}`} className="underline">{t("pcredLink")}</Link></>}</p>}
      {result && (stale
        ? <p role="status" className="text-[12.5px] text-text-4">{ts("stale")}</p>
        : <section aria-label={t("title")} className="flex flex-col gap-3 rounded-[10px] border border-border-soft p-3.5 text-[13px]">
            <Result te={te} data={result} items={items} money={money} percent={percent} />
            <p className="text-[12px] text-text-4">{t("disclaimer")}</p>
          </section>)}
    </div>
  );
}

/** `ibsCbs` is open: show the plain values it carries (rates and amounts) as `name: value`. */
function ibsCbsRows(value: Record<string, unknown> | null | undefined): [string, string][] {
  if (!value) return [];
  return Object.entries(value).filter(([, v]) => ["string", "number"].includes(typeof v)).map(([k, v]) => [k, String(v)]);
}

function Result({ te, data, items, money, percent }: { te: ReturnType<typeof useTranslations>; data: TaxPreview; items: NfeItemInput[]; money: (v: unknown) => string; percent: (v: unknown) => string }) {
  const t = useTranslations("Nfe.form.taxPreview");
  const totalCredit = num(data.totals.vCredICMSSN);
  const totalApprox = num(data.totals.vTotTrib);
  const totalIbs = ibsCbsRows(data.totals.ibsCbs);
  const totalPercent = num(data.totals.vTotTribPercent);
  /** A friendly text by code (in the person's language); an unknown code keeps the API's own message. */
  const warningText = (warning: TaxPreviewWarning) => {
    const { code, message } = warningParts(warning);
    const key = code ? errorCodeKey(code) : "";
    return key && te.has(key) ? te(key) : message || code;
  };
  // The MEI limit notice has its own block above: it is never listed twice.
  const generalWarnings = data.warnings.filter((warning) => !isMeiWarningCode(warningParts(warning).code));
  return (
    <div className="flex flex-col gap-4">
      {data.items.map((item, index) => {
        const approx = item.approximateTaxes;
        const credit = num(item.icmsSn?.vCredICMSSN);
        const ibs = ibsCbsRows(item.ibsCbs);
        return (
          <section key={item.nItem} aria-label={t("item", { number: item.nItem, description: items[index]?.description ?? "" })} className="flex flex-col gap-1.5 border-b border-border-soft pb-3 text-[13px]">
            <p className="font-medium">{t("item", { number: item.nItem, description: items[index]?.description ?? "" })}</p>
            <p className="text-text-2">{t("itemTotal")}: <span className="font-mono">{money(item.vProd)}</span></p>
            {approx ? (
              <div className="text-text-2">
                <p>{t("approx")}: <strong className="font-mono">{money(approx.total)}</strong> ({t("percent", { percent: percent(approx.percent) })})</p>
                <p className="text-[12.5px] text-text-3">{t("federal")} {money(approx.federal)} · {t("state")} {money(approx.state)} · {t("municipal")} {money(approx.municipal)}</p>
                <p className="text-[12.5px] text-text-3">{t("source", { source: approx.source, version: approx.version })}</p>
              </div>
            ) : <p className="text-[12.5px] text-text-3">{item.warnings.some((w) => warningParts(w).code === "IBPT_TABLE_UNAVAILABLE") ? t("ibptUnavailable") : t("noApprox")}</p>}
            {credit !== null && credit > 0 && (
              <p className="text-text-2">{t("credit", { csosn: item.icmsSn.csosn })}: <strong className="font-mono">{money(credit)}</strong>{num(item.icmsSn.pCredSN) !== null && <span className="text-text-3"> ({t("creditRate", { rate: num(item.icmsSn.pCredSN) ?? 0 })})</span>}</p>
            )}
            {ibs.length > 0 && <p className="text-[12.5px] text-text-3">{t("ibsCbs")}: {ibs.map(([k, v]) => `${k} ${v}`).join(" · ")}</p>}
            {item.warnings.filter((warning) => !isMeiWarningCode(warningParts(warning).code)).filter((warning) => !(approx === null && warningParts(warning).code === "IBPT_TABLE_UNAVAILABLE")).map((warning, i) => <p key={`${warningParts(warning).code}-${i}`} role="note" className="text-[12.5px] text-warn">{warningText(warning)}</p>)}
          </section>
        );
      })}
      <div className="flex flex-col gap-1 text-[13px] text-text-2">
        <p className="font-medium">{t("totals")}</p>
        <p>{t("totalProducts")}: <span className="font-mono">{money(data.totals.vProd)}</span></p>
        {totalApprox !== null && <p>{t("totalApprox")}: <span className="font-mono">{money(totalApprox)}</span>{totalPercent !== null && <span className="text-text-3"> ({t("percent", { percent: percent(totalPercent) })})</span>}</p>}
        {totalCredit !== null && totalCredit > 0 && <p>{t("totalCredit")}: <span className="font-mono">{money(totalCredit)}</span></p>}
        {totalIbs.length > 0 && <p className="text-[12.5px] text-text-3">{t("ibsCbs")}: {totalIbs.map(([k, v]) => `${k} ${v}`).join(" · ")}</p>}
      </div>
      <MeiLimitNotice warnings={data.warnings} />
      {generalWarnings.length > 0 && (
        <div role="note" className="banner banner-warn flex flex-col gap-1">
          <p className="font-medium">{t("warnings")}</p>
          {generalWarnings.map((warning, i) => <p key={`${warningParts(warning).code}-${i}`}>{warningText(warning)}</p>)}
        </div>
      )}
    </div>
  );
}
