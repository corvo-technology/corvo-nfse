"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { FlaskConical, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TaxResults, type TaxCalculation } from "@/components/nfe/tax-preview";
import type { NfeItemInput } from "@/lib/nfe";

export interface NfeSummaryRow { label: string; value: string; mono?: boolean }

interface NfeSummaryProps {
  formId: string;
  isLive: boolean;
  /** The total of the items, already formatted. */
  total: string;
  hasTotal: boolean;
  rows: NfeSummaryRow[];
  /** What is still missing, in the person's words; it only informs, the API checks everything again. */
  missing: string[];
  issueLabel: string;
  busy: "validate" | "submit" | null;
  productionLocked: boolean;
  /** Refused for lack of notes: the alert holds the main button, so this one steps back. */
  blocked?: boolean;
  onValidate: () => void;
  calculation: TaxCalculation;
  items: NfeItemInput[];
}

function SummaryRow({ label, value, mono }: NfeSummaryRow) {
  if (!value) return null;
  return (
    <div className="flex items-baseline justify-between gap-4 text-[13px]">
      <dt className="flex-none text-text-4">{label}</dt>
      <dd className={`min-w-0 truncate text-right text-text-2 ${mono ? "font-mono tabular-nums" : ""}`}>{value}</dd>
    </div>
  );
}

/** The "Resumo da nota" column of the NF-e and NFC-e screens: same look and same buttons as the NFS-e one. */
export function NfeSummary({ formId, isLive, total, hasTotal, rows, missing, issueLabel, busy, productionLocked, blocked = false, onValidate, calculation, items }: NfeSummaryProps) {
  const t = useTranslations("Nfe.form.summary");
  const tc = useTranslations("Common");
  const router = useRouter();
  return (
    <aside aria-label={t("title")} className="surface dash-in dash-in-2 flex flex-col gap-5 p-5 sm:p-6 lg:sticky lg:top-20">
      <div className="flex items-center justify-between">
        <p className="eyebrow">{t("title")}</p>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.08em] ${isLive ? "border-accent-border bg-accent-surface text-accent" : "border-warn/40 bg-warn/10 text-warn"}`}>
          {isLive ? <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent" /> : <FlaskConical size={11} aria-hidden />}
          {isLive ? t("live") : t("test")}
        </span>
      </div>

      <div>
        <p className="text-[12.5px] text-text-4">{t("total")}</p>
        <p aria-live="polite" className={`mt-1 font-mono text-[32px] font-medium leading-none tracking-[-0.03em] tabular-nums transition-colors ${hasTotal ? "text-text" : "text-text-5"}`}>{total}</p>
      </div>

      <dl className="flex flex-col gap-2.5 border-t border-border-soft pt-4">{rows.map((row) => <SummaryRow key={row.label} {...row} />)}</dl>

      {isLive && (
        <p className="flex items-start gap-2 rounded-[9px] border border-warn/30 bg-warn/5 p-3 text-[12.5px] text-text-3">
          <ShieldAlert size={14} aria-hidden className="mt-0.5 flex-none text-warn" />
          {t("liveWarning")}
        </p>
      )}

      <div className="flex flex-col gap-3">
        <p id="nfe-missing" role="status" className={`text-[13px] leading-5 ${missing.length ? "text-text-3" : "text-accent"}`}>
          {missing.length ? t("missing", { fields: missing.join(", ") }) : t("ready")}
        </p>
        <Button type="submit" form={formId} variant={blocked ? "secondary" : "accent"} loading={busy === "submit"} disabled={busy !== null || productionLocked} aria-describedby="nfe-missing" className="w-full">{issueLabel}</Button>
        <Button variant="secondary" loading={busy === "validate"} disabled={busy !== null} onClick={onValidate} className="w-full">{t("validate")}</Button>
        <Button variant="ghost" onClick={() => void calculation.calculate()} loading={calculation.calculating} disabled={!calculation.ready || busy !== null} className="w-full">
          {calculation.calculating ? t("calculating") : t("calculate")}
        </Button>
        <TaxResults calculation={calculation} items={items} />
        <Button variant="ghost" onClick={() => router.back()} disabled={busy !== null} className="w-full">{tc("cancel")}</Button>
      </div>
    </aside>
  );
}
