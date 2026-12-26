"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { invoices, companies, collectAll } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { showsInvoiceError } from "@/lib/api-errors";
import { canCancelInvoice, isCancellationRefused, cancellationRefusal, canSubstituteInvoice, showsCancellationRequested, showsCancellationReason } from "@/lib/invoice-cancellation";
import type { Invoice, InvoiceEvent } from "@/lib/types";
import { ArrowLeft, CheckCircle2, ChevronDown, CircleSlash, Clock3, XCircle } from "lucide-react";
import { maskTaxId } from "@/lib/masks";
import { findMunicipality, loadMunicipalities } from "@/lib/nfse-municipalities";
import { Button } from "@/components/ui/button";
import { CancelInvoiceDialog } from "@/components/dashboard/cancel-invoice-dialog";
import { SubstituteInvoiceDialog } from "@/components/dashboard/substitute-invoice-dialog";
import { ResendEmailDialog } from "@/components/invoices/resend-email-dialog";
import { ProxyRejectionHint } from "@/components/office/proxy-rejection-hint";
import { ManualReviewActions } from "@/components/invoices/manual-review-actions";
import { InvoiceWebhookDeliveries } from "@/components/invoices/invoice-webhook-deliveries";
import { FirstNoteBanner } from "@/components/onboarding/first-note-banner";
import { DetailSkeleton } from "@/components/ui/detail-skeleton";
import { copyInvoiceHref } from "@/lib/invoice-copy";
import { invoiceOrigin, originText } from "@/lib/invoice-origin";
import { timeAgo } from "@/lib/i18n-helpers";
import { formatScheduledDate, isScheduled } from "@/lib/invoice-schedule";
import { useApiErrorText, useInvoiceErrorText } from "@/lib/use-api-error";

const pending = new Set(["queued", "processing", "retry_pending", "reconciliation_required", "cancelling"]);
/** Scheduled invoices wait for their day; reconciliation asks the portal again every few minutes. */
const pollMs = (invoice: Invoice) => (isScheduled(invoice) ? 60000 : invoice.status === "reconciliation_required" ? 30000 : 5000);
const TONE: Record<string, string> = { queued: "bg-text-4", processing: "bg-accent", retry_pending: "bg-warn", authorized: "bg-ok", rejected: "bg-danger", failed: "bg-danger", reconciliation_required: "bg-warn", manual_review: "bg-warn", cancelling: "bg-warn", cancelled: "bg-text-4" };
/** The result card: green when the note is valid, warm red when it was refused, neutral in between. */
const CARD = { ok: "note-ok", refused: "note-refused", neutral: "border-border bg-surface" };

function Datum({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <div className={`min-w-0 break-words ${wide ? "sm:col-span-2" : ""}`}><p className="text-[13px] text-text-3">{label}</p>{children}</div>;
}

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>(); const t = useTranslations("InvoiceDetail"); const to = useTranslations("InvoiceOrigin"); const ts = useTranslations("Invoices.status"); const tc = useTranslations("Common"); const locale = useLocale(); const { can } = useAuth(); const [cancelOpen, setCancelOpen] = useState(false); const [substituteOpen, setSubstituteOpen] = useState(false); const [resendOpen, setResendOpen] = useState(false); const router = useRouter();
  const apiError = useApiErrorText();
  const invoiceError = useInvoiceErrorText();
  const tReview = useTranslations("ManualReview");
  const tv = useTranslations("InvoiceView");
  // Names to show instead of ids; the screen works without them.
  const [issuer, setIssuer] = useState<{ id: string; name: string } | null>(null);
  const [city, setCity] = useState<{ code: string; name: string } | null>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null); const [events, setEvents] = useState<InvoiceEvent[]>([]);
  const [error, setError] = useState<string | null>(null); const [revision, setRevision] = useState(0); const [downloading, setDownloading] = useState(false); const downloadBusy = useRef(false);
  useEffect(() => {
    const abort = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined; let running = false; let historyStatus: string | null = null;
    async function load() {
      if (abort.signal.aborted || running) return;
      running = true;
      try {
        // Poll only the invoice; the history is refetched when the status changes.
        const value = await invoices.get(id, abort.signal);
        const history = value.status !== historyStatus ? await collectAll((cursor) => invoices.events(id, { cursor, limit: 1000 }, abort.signal)) : null;
        if (abort.signal.aborted) return;
        historyStatus = value.status;
        setInvoice(value); if (history) setEvents(history); setError(null);
        if (pending.has(value.status) && !document.hidden) timer = setTimeout(load, pollMs(value));
      } catch (cause) { if (!abort.signal.aborted) setError(apiError(cause, t("failed"))); }
      finally { running = false; }
    }
    const visibility = () => { clearTimeout(timer); if (!document.hidden) void load(); };
    void load(); document.addEventListener("visibilitychange", visibility);
    return () => { abort.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", visibility); };
  }, [id, revision, t]);
  const companyId = invoice?.companyId;
  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    Promise.resolve().then(() => companies.get(companyId)).then((company) => { if (!cancelled) setIssuer({ id: companyId, name: company.tradeName || company.legalName }); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [companyId]);
  const municipalityCode = invoice?.serviceSnapshot?.municipalityCode;
  useEffect(() => {
    if (!municipalityCode) return;
    let cancelled = false;
    loadMunicipalities().then((data) => { const row = findMunicipality(data.rows, municipalityCode); if (!cancelled && row) setCity({ code: municipalityCode, name: `${row[1]} - ${row[2]}` }); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [municipalityCode]);
  async function download(kind: "pdf" | "xml") {
    if (downloadBusy.current) return;
    downloadBusy.current = true; setDownloading(true); setError(null);
    try {
      const blob = await invoices[kind](id); const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `nfse-${id}.${kind}`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) { setError(apiError(cause, t("failed"))); }
    finally { downloadBusy.current = false; setDownloading(false); }
  }
  if (!invoice || invoice.id !== id) return error ? <div className="flex flex-col gap-4"><p role="alert">{error}</p><Button onClick={() => setRevision((value) => value + 1)}>{t("refresh")}</Button></div> : <DetailSkeleton label={t("loading")} />;
  const cancellable = canCancelInvoice(invoice.status, can("nfse.invoices.issue")); const substitutable = canSubstituteInvoice(invoice.status, can("nfse.invoices.issue")); const hasDocuments = Boolean(invoice.authorizedAt); const scheduled = isScheduled(invoice);
  const refusalText = (reason?: string | null) => { const { code, message } = cancellationRefusal(reason); return message ? invoiceError(code, message) : ""; };
  const date = (value: string) => new Date(value).toLocaleString(locale === "pt" ? "pt-BR" : "en-US");
  const brl = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { style: "currency", currency: "BRL" });
  const money = brl.format(invoice.amount); const origin = invoiceOrigin(invoice);
  const canIssue = can("nfse.invoices.issue");
  const refused = invoice.status === "rejected" || invoice.status === "failed";
  const authorized = invoice.status === "authorized";
  const tone = authorized ? "ok" : refused ? "refused" : "neutral";
  const Icon = authorized ? CheckCircle2 : refused ? XCircle : invoice.status === "cancelled" ? CircleSlash : Clock3;
  const state = scheduled ? "scheduled" : invoice.status;
  const title = invoice.nfseNumber ? tv(`titleNumbered.${state}`, { number: String(invoice.nfseNumber) }) : tv(`title.${state}`);
  const customerName = invoice.customerName || t("anonymousCustomer");
  // Only says the files reached the customer when the API reports the e-mail as sent.
  const mail = !authorized ? null : invoice.lastEmailStatus === "sent" && invoice.customerSnapshot?.email ? tv("mail.sent") : invoice.lastEmailStatus === "queued" ? tv("mail.queued") : invoice.lastEmailStatus === "failed" ? tv("mail.failed") : null;
  const serviceDate = new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { dateStyle: "medium" }).format(new Date(`${invoice.competenceDate.slice(0, 10)}T12:00:00`));
  const resendable = authorized && hasDocuments && canIssue;
  return <div className="note-ui mx-auto flex w-full max-w-[760px] flex-col gap-5">
    <Link href="/app/invoices" className="note-link self-start gap-2"><ArrowLeft size={16} aria-hidden />{tv("back")}</Link>
    {error && <p role="alert" className="banner banner-danger">{error}</p>}
    <section aria-labelledby="note-title" data-tone={tone} className={`flex flex-col gap-4 rounded-[12px] border p-5 sm:p-7 ${CARD[tone]}`}>
      <div className="flex items-start gap-3">
        <Icon size={26} aria-hidden className={`flex-none ${authorized ? "text-accent" : refused ? "text-danger" : "text-text-3"}`} />
        <h1 id="note-title" className="min-w-0 text-[22px] font-semibold leading-tight text-text sm:text-[26px]">{title}</h1>
      </div>
      <p className="break-words text-[40px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-text sm:text-[56px]">{money}</p>
      <p className="break-words text-[15px] text-text-2">{customerName}.{mail ? ` ${mail}` : ""}</p>
      {scheduled ? <p role="status" className="text-[15px] text-text-2">{t("scheduledBanner", { date: formatScheduledDate(invoice.scheduledFor!, locale, true) })}</p> : !authorized && <p className="text-[15px] text-text-2">{t(`timeline.${invoice.status}`)}</p>}
      {showsInvoiceError(invoice) && <p role="alert" className="break-words text-[15px] font-medium text-danger">{invoice.lastErrorCode ? `${invoice.lastErrorCode}: ` : ""}{invoiceError(invoice.lastErrorCode, invoice.lastErrorMessage)}</p>}
      {showsCancellationRequested(invoice.status, invoice.cancellationRequestedAt) && <p className="text-[15px] text-text-2">{t("cancel.requested")}</p>}
      {(hasDocuments || (refused && canIssue)) && <div className="flex flex-wrap gap-2.5 pt-1">
        {refused && canIssue && <Link href={copyInvoiceHref(invoice.id)} className="btn btn-issue max-sm:w-full">{tv("fix")}</Link>}
        {hasDocuments && <>
          <Button disabled={downloading} variant="secondary" className={`max-sm:flex-1 ${authorized ? "btn-issue" : ""}`} onClick={() => void download("pdf")}>{tv("downloadPdf")}</Button>
          <Button disabled={downloading} variant="secondary" className="max-sm:flex-1" onClick={() => void download("xml")}>{tv("downloadXml")}</Button>
        </>}
      </div>}
      {!hasDocuments && <p className="text-[14px] text-text-3">{t("documentsHint")}</p>}
    </section>
    <div className="flex flex-wrap gap-2.5">
      {canIssue && !refused && <Link href={copyInvoiceHref(invoice.id)} className="btn btn-secondary max-sm:flex-1">{tv("again")}</Link>}
      {resendable && <Button variant="secondary" className="max-sm:flex-1" onClick={() => setResendOpen(true)}>{t("resend.open")}</Button>}
      <Button variant="ghost" onClick={() => setRevision((value) => value + 1)}>{t("refresh")}</Button>
    </div>
    {invoice.status === "manual_review" && (canIssue ? <ManualReviewActions invoiceIds={[invoice.id]} dpsUsedByOther={invoice.lastErrorCode === "DPS_NUMBER_USED_BY_OTHER_NFSE"} onDone={() => setRevision((value) => value + 1)} /> : <p role="status" className="banner banner-warn">{tReview("askAdmin")}</p>)}
    {invoice.portalFlag && authorized && <p role="status" className="banner"><strong>{t(`portalFlag.${invoice.portalFlag}`)}.</strong> {t(`portalFlagHint.${invoice.portalFlag}`)}</p>}
    {invoice.lastErrorCode === "NFSE_PROXY_NOT_AUTHORIZED" && <ProxyRejectionHint companyId={invoice.companyId} />}
    <FirstNoteBanner invoiceId={invoice.id} />
    <section aria-labelledby="note-data" className="surface p-5 sm:p-6">
      <h2 id="note-data" className="mb-4 text-[18px] font-semibold text-text">{tv("data")}</h2>
      <div className="grid gap-4 text-[15px] sm:grid-cols-2">
        <Datum label={tv("customer")}><p>{customerName}</p><p className="text-[14px] text-text-3">{invoice.customerSnapshot?.foreign ? invoice.customerTaxId : maskTaxId(invoice.customerTaxId ?? "")}</p></Datum>
        <Datum label={t("service")}><p>{invoice.serviceDescription}</p><p className="text-[14px] text-text-3">{invoice.serviceSnapshot.code}</p></Datum>
        <Datum label={tv("serviceDate")}><p>{serviceDate}</p></Datum>
        {issuer && issuer.id === invoice.companyId && <Datum label={tv("issuedBy")}><p>{issuer.name}</p></Datum>}
        {origin.kind === "api" ? <Datum label={tv("yourCode")}><p className="select-all break-all">{invoice.externalId || "—"}</p></Datum> : null}
        <Datum label={to("label")}><p>{originText(origin, to)}</p>{origin.kind !== "api" && invoice.externalId ? <p className="select-all break-all text-[13px] text-text-3" data-testid="raw-reference">{invoice.externalId}</p> : null}</Datum>
        {invoice.serviceSnapshot.municipalityCode && <Datum label={tv("city")}><p>{city && city.code === invoice.serviceSnapshot.municipalityCode ? city.name : invoice.serviceSnapshot.municipalityCode}</p>{city && city.code === invoice.serviceSnapshot.municipalityCode && <p className="text-[14px] text-text-3">IBGE {city.code}</p>}</Datum>}
        {invoice.deduction ? <Datum label={t("deduction")}><p>{brl.format(invoice.deduction)}</p></Datum> : null}
        {invoice.serviceSnapshot?.purchaseOrder ? <Datum label={t("purchaseOrder")}><p>{invoice.serviceSnapshot.purchaseOrder}</p></Datum> : null}
        {invoice.serviceSnapshot?.notes ? <Datum label={t("notes")} wide><p className="whitespace-pre-line">{invoice.serviceSnapshot.notes}</p></Datum> : null}
        {invoice.cancellationReason && showsCancellationReason(invoice.status) && <Datum label={t("cancel.reasonLabel")} wide><p>{t(`cancel.reasons.${invoice.cancellationReason}`)}</p>{invoice.cancellationDescription && <p className="text-[14px] text-text-3">{invoice.cancellationDescription}</p>}</Datum>}
        <Datum label={tv("id")} wide><p className="select-all break-all text-[14px] text-text-3">{invoice.id}</p></Datum>
      </div>
    </section>
    <details className="surface group">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-3 sm:px-6 [&::-webkit-details-marker]:hidden">
        <span className="text-[16px] font-semibold text-text">{tv("history")}</span>
        <ChevronDown size={18} aria-hidden className="flex-none text-text-3 transition-transform group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-5 px-5 pb-5 sm:px-6 sm:pb-6">
    <div className="flex flex-col gap-5"><h2 className="font-medium">{t("events")}</h2>{events.length === 0 && <p className="text-sm text-text-3">{t("noEvents")}</p>}
      <ol className="flex flex-col">{events.map((event, index) => {
        const last = index === events.length - 1; const waiting = last && pending.has(event.to); const refused = isCancellationRefused(event); const tone = refused ? "bg-warn" : TONE[event.to];
        return <li key={event.id} className="relative flex gap-4 pb-6 last:pb-0">
          {(!last || waiting) && <span aria-hidden className="absolute left-[7px] top-5 h-[calc(100%-1.25rem)] w-px bg-border-strong" />}
          <span aria-hidden className={`relative mt-1 size-[15px] shrink-0 rounded-full border-2 border-bg ${tone} ${waiting ? "animate-pulse" : ""}`} />
          <div className="min-w-0 flex-1"><div className="flex flex-wrap items-baseline justify-between gap-x-3"><p className={last ? "font-medium text-text" : "text-text-2"}>{refused ? t("timeline.cancellationRefusedTitle") : event.source === "portal" ? (event.portalEvent && t.has(`portalEvent.${event.portalEvent}`) ? t(`portalEvent.${event.portalEvent}`) : t("portalEvent.other")) : last && scheduled && event.to === "queued" ? ts("scheduled") : ts(event.to)}</p><time dateTime={event.at} title={date(event.at)} className="text-[12.5px] text-text-4">{timeAgo(event.at, tc)}</time></div><p className="text-sm text-text-3">{refused ? [t("timeline.cancellationRefused"), refusalText(event.reason)].filter(Boolean).join(" ") : event.source === "portal" ? [t("portalSource"), event.reason].filter(Boolean).join(" · ") : last && scheduled && event.to === "queued" ? t("timeline.scheduled", { date: formatScheduledDate(invoice.scheduledFor!, locale, true) }) : t(`timeline.${event.to}`)}</p></div>
        </li>;
      })}</ol>
    </div>
    <InvoiceWebhookDeliveries invoiceId={invoice.id} />
      </div>
    </details>
    {(substitutable || cancellable) && <section aria-labelledby="note-wrong" className="mt-4 flex flex-col gap-3 border-t border-border pt-6">
      <h2 id="note-wrong" className="text-[18px] font-semibold text-text">{tv("wrong")}</h2>
      <p className="text-[15px] text-text-3">{substitutable ? tv("wrongBoth") : tv("wrongCancel")}</p>
      <div className="flex flex-wrap gap-2.5">
        {substitutable && <Button variant="secondary" className="max-sm:flex-1" onClick={() => setSubstituteOpen(true)}>{t("substitute.open")}</Button>}
        {cancellable && <Button variant="danger" className="max-sm:flex-1" onClick={() => setCancelOpen(true)}>{t("cancel.open")}</Button>}
      </div>
    </section>}
    {resendOpen && <ResendEmailDialog invoiceId={invoice.id} defaultEmail={invoice.customerSnapshot?.email ?? ""} open={resendOpen} onClose={() => setResendOpen(false)} onSent={() => setResendOpen(false)} />}
    {substituteOpen && substitutable && <SubstituteInvoiceDialog invoice={invoice} open={substituteOpen} onClose={() => setSubstituteOpen(false)} onSubstituted={(substitute) => { setSubstituteOpen(false); router.push(`/app/invoices/${substitute.id}`); }} />}
    {cancelOpen && cancellable && <CancelInvoiceDialog invoice={invoice} open={cancelOpen} onClose={() => setCancelOpen(false)} onCancelled={(updated) => { setCancelOpen(false); setInvoice(updated); setRevision((value) => value + 1); }} />}
  </div>;
}
