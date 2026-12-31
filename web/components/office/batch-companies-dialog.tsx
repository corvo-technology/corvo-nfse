"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { companies, type CompanyBatchResult, type OfficeCertificate } from "@/lib/api";
import { BATCH_LIMIT, parseBatchLines } from "@/lib/office";
import { maskCnpj } from "@/lib/masks";
import { useApiErrorText } from "@/lib/use-api-error";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";

const STATUS_VARIANT: Record<string, BadgeVariant> = { created: "accent", exists: "info", error: "danger" };

/** "Adicionar em lote": paste CNPJs, pick the office certificate, see what happened to each row. */
export function BatchCompaniesDialog({ open, onClose, certificates, defaultSeries, onDone }: { open: boolean; onClose: () => void; certificates: OfficeCertificate[]; defaultSeries: string; onDone: () => void }) {
  const t = useTranslations("Office.batch");
  const apiError = useApiErrorText();
  const active = certificates.filter((certificate) => certificate.status === "active");
  const [text, setText] = useState("");
  // Until the user picks, the first active certificate, whenever the list arrives; "" is the pick "each company uploads its own".
  const [picked, setCertificateId] = useState<string | null>(null);
  const certificateId = picked ?? active[0]?.id ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompanyBatchResult | null>(null);
  const lines = useMemo(() => parseBatchLines(text), [text]);
  const sendable = lines.filter((line) => !line.problem);
  const tooMany = sendable.length > BATCH_LIMIT;

  function close() {
    if (busy) return;
    if (result) onDone();
    setText(""); setResult(null); setError(null); setCertificateId(null);
    onClose();
  }

  async function submit() {
    if (busy || sendable.length === 0 || tooMany) return;
    setBusy(true); setError(null);
    try {
      setResult(await companies.createBatch({
        items: sendable.map((line) => ({ cnpj: line.cnpj, ...(line.aliquota ? { aliquota: line.aliquota } : {}) })),
        ...(certificateId ? { certificateId } : {}),
      }));
    } catch (cause) { setError(apiError(cause, t("failed"))); }
    finally { setBusy(false); }
  }

  const rowText = (row: CompanyBatchResult["results"][number]) => row.status === "error" ? (row.code && t.has(`codes.${row.code}`) ? t(`codes.${row.code}`) : row.message ?? t("codes.COMPANY_CREATE_FAILED")) : t(`status.${row.status}`);

  return (
    <Modal open={open} onClose={close} title={t("title")} wide>
      {result ? (
        <div className="flex flex-col gap-4" data-testid="batch-result">
          <p role="status" className="text-[14px] text-text">{t("summary", { created: result.created, exists: result.exists, errors: result.errors })}</p>
          <ul className="flex max-h-[320px] flex-col overflow-auto rounded-lg border border-border">
            {result.results.map((row, index) => (
              <li key={`${row.cnpj}-${index}`} className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft px-3.5 py-2.5 first:border-t-0">
                <span className="font-mono text-[12.5px] text-text-2">{maskCnpj(row.cnpj)}</span>
                <span className="flex items-center gap-2 text-[12.5px] text-text-3">
                  {row.status === "error" && <span>{rowText(row)}</span>}
                  <Badge variant={STATUS_VARIANT[row.status] ?? "gray"}>{t(`status.${row.status}`)}</Badge>
                  {row.companyId && <Link href={`/app/companies/${row.companyId}`} className="underline underline-offset-2 hover:text-text">{t("open")}</Link>}
                </span>
              </li>
            ))}
          </ul>
          <Button variant="accent" onClick={close} className="self-end">{t("close")}</Button>
        </div>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <p className="text-[13px] text-text-3">{t("intro")}</p>
          <Field label={t("list")} hint={t("listHint", { limit: BATCH_LIMIT })}>
            {(control) => <textarea {...control} className="field min-h-[130px] font-mono text-[13px]" spellCheck={false} placeholder={"11.222.333/0001-81\n11.444.777/0001-61;6,54"} value={text} onChange={(event) => setText(event.target.value)} />}
          </Field>
          <Field label={t("certificate")}>
            {(control) => (
              <Select {...control} value={certificateId} onChange={(event) => setCertificateId(event.target.value)}>
                {active.map((certificate) => <option key={certificate.id} value={certificate.id}>{t("certificateOption", { name: certificate.holderName })}</option>)}
                <option value="">{t("ownLater")}</option>
              </Select>
            )}
          </Field>
          <p className="text-[12.5px] text-text-4">{t("series", { series: defaultSeries })} <Link href="/app/settings/workspace" className="underline underline-offset-2">{t("seriesChange")}</Link></p>
          {lines.length > 0 && (
            <div data-testid="batch-preview" className="flex flex-col gap-1.5">
              <p className="text-[12.5px] font-medium text-text-2">{t("preview", { count: sendable.length })}</p>
              <ul className="flex max-h-[180px] flex-col overflow-auto rounded-lg border border-border">
                {lines.map((line) => (
                  <li key={line.line} className="flex items-center justify-between gap-2 border-t border-border-soft px-3.5 py-2 first:border-t-0">
                    <span className="font-mono text-[12.5px] text-text-2">{line.problem === "invalid" || line.problem === "rate" ? line.raw : maskCnpj(line.cnpj)}</span>
                    {line.problem ? <Badge variant="danger">{t(`problem.${line.problem}`)}</Badge> : <Badge variant="accent">{t("ready")}</Badge>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {tooMany && <p role="alert" className="banner banner-danger">{t("tooMany", { limit: BATCH_LIMIT })}</p>}
          {error && <p role="alert" className="banner banner-danger">{error}</p>}
          <Button type="submit" variant="accent" loading={busy} disabled={sendable.length === 0 || tooMany} className="self-end">{t("submit", { count: sendable.length })}</Button>
        </form>
      )}
    </Modal>
  );
}
