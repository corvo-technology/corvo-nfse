"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, FileSpreadsheet, FileText, Plus, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { collectAll, companies as companiesApi, invoices as invoicesApi, type Page } from "@/lib/api";
import { listNfe, NFE_STATUSES, type NfeStatus } from "@/lib/nfe";
import { useCursorPagination } from "@/lib/use-cursor-pagination";
import { useMediaQuery } from "@/lib/use-media-query";
import { usePendingSales } from "@/lib/use-pending-sales";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { isScheduled } from "@/lib/invoice-schedule";
import type { InvoiceOriginKind } from "@/lib/invoice-origin";
import type { Company, InvoiceStatus } from "@/lib/types";
import { fromInvoice, fromNfe, fromSummary, noteTabs, originsFor, situationsFor, type NoteRow, type NoteTab } from "@/lib/notes";
import { useNewNoteHref } from "@/components/dashboard/new-invoice-menu";
import { PendingSalesPanel } from "@/components/dashboard/integrations/pending-sales-panel";
import { InvoicePackageButton } from "@/components/invoices/invoice-package-button";
import { ManualReviewActions } from "@/components/invoices/manual-review-actions";
import { NeedsYou } from "@/components/notes/needs-you";
import { NotesTable } from "@/components/notes/notes-table";
import { SchedulePanel } from "@/components/schedules/schedule-panel";
import { Button } from "@/components/ui/button";
import { DataTableSkeleton } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";

export default function InvoicesPage() {
  return <Suspense><NotesList /></Suspense>;
}

/** "Notas": NFS-e, NF-e and NFC-e in one screen. The tab and the filters live in the address. */
function NotesList() {
  const t = useTranslations("Notes");
  const ti = useTranslations("Invoices");
  const tn = useTranslations("Nfe");
  const tOrigin = useTranslations("InvoiceOrigin");
  const tc = useTranslations("Common");
  const { can, fiscalEnvironment, features } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const wide = useMediaQuery("(min-width: 640px)");
  const newNoteHref = useNewNoteHref();

  const { types, tabs } = noteTabs(can);
  const asked = params.get("type") as NoteTab | null;
  const tab: NoteTab = asked && tabs.includes(asked) ? asked : tabs.length ? "all" : (types[0] ?? "nfse");
  const situations = situationsFor(tab, can);
  const situation = situations.includes(params.get("filter") ?? "") ? params.get("filter")! : "";
  const origins = originsFor(tab);
  const origin = origins.find((value) => value === params.get("origin"));
  const companyId = params.get("company") ?? "";

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [revision, setRevision] = useState(0);

  const change = (values: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [name, value] of Object.entries(values)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    const query = next.toString();
    router.replace(query ? `/app/invoices?${query}` : "/app/invoices", { scroll: false });
  };

  // Scheduled notes are queued ones with a date ahead: the API is asked for the queued.
  const status = situation === "scheduled" ? "queued" : situation === "sales" ? "" : situation;
  const fetchPage = async (cursor?: string, signal?: AbortSignal): Promise<Page<NoteRow>> => {
    const base = { limit: 50, cursor, ...(companyId ? { companyId } : {}) };
    if (tab === "all") {
      const page = await invoicesApi.summaries({ ...base, ...(status ? { status } : {}), ...(origin ? { origin } : {}) }, signal);
      return { ...page, items: page.items.map(fromSummary) };
    }
    if (tab === "nfse") {
      const page = await invoicesApi.list({ ...base, ...(status ? { status: status as InvoiceStatus } : {}), ...(origin ? { origin: origin as InvoiceOriginKind } : {}) }, signal);
      return { ...page, items: page.items.map(fromInvoice) };
    }
    // "queued" is also a state of the NF-e; a state the API does not know would be refused.
    const page = await listNfe({ ...base, type: tab, ...(NFE_STATUSES.includes(status as NfeStatus) ? { status: status as NfeStatus } : {}) }, signal);
    return { ...page, items: page.items.map(fromNfe) };
  };
  const { items, loading, loadingMore, hasMore, error, loadMore, reload } = useCursorPagination(fetchPage, [tab, status, origin, companyId]);
  const pendingSales = usePendingSales();

  const moreVisible = moreOpen || companyId !== "";
  useEffect(() => {
    if (!moreVisible) return;
    const abort = new AbortController();
    collectAll((cursor) => companiesApi.list({ cursor, limit: 100 }, abort.signal))
      .then((rows) => { if (!abort.signal.aborted) setCompanies(rows); })
      .catch(() => undefined);
    return () => abort.abort();
  }, [moreVisible]);

  const rows = (items ?? []).filter((note) => situation !== "scheduled" || isScheduled({ status: note.status as InvoiceStatus, scheduledFor: note.scheduledFor }));
  const showingSales = situation === "sales";
  const goods = tab === "nfe" || tab === "nfce";
  const reviewable = situation === "manual_review" && !loading && can("nfse.invoices.issue") ? rows.filter((note) => note.type === "nfse").map((note) => note.id) : [];
  // The environment of the NF-e and NFC-e: test, production, or production not open yet.
  const notice = fiscalEnvironment !== "live" ? tn("homologationNotice") : features?.nfeProduction ? tn("liveNotice") : tn("form.productionLocked");
  const stateLabel = (value: string) => {
    if (value === "scheduled") return t("scheduled");
    if (value === "sales") return t("sales");
    return tab === "nfe" || tab === "nfce" || !ti.has(`filters.${value}`) ? tn(`status.${value}`) : ti(`filters.${value}`);
  };
  const filtering = Boolean(situation || origin || companyId);

  const actions = (
    <div className="flex flex-wrap items-center gap-2.5">
      {can("nfse.invoices.issue") && <Link href="/app/invoices/import" className="btn btn-secondary"><FileSpreadsheet size={16} aria-hidden />{t("import")}</Link>}
      {can("nfse.invoices.view") && <InvoicePackageButton label={t("download")} />}
      {wide && newNoteHref && <Link href={newNoteHref} className="btn btn-accent !min-h-12 px-5"><Plus size={16} aria-hidden />{t("new")}</Link>}
    </div>
  );

  const label = "flex items-center gap-2 text-[14px] text-text-2 max-sm:w-full max-sm:justify-between";
  const select = "!w-[140px] max-sm:!w-[65%]";
  const filters = (
    <div className="flex flex-wrap items-center gap-3 max-sm:flex-col max-sm:items-stretch">
      <label className={label}>
        <span>{t("situation")}</span>
        <Select className={select} value={situation} onChange={(event) => change({ filter: event.target.value })}>
          <option value="">{t("situationAll")}</option>
          {situations.map((value) => <option key={value} value={value}>{stateLabel(value)}</option>)}
        </Select>
      </label>
      {origins.length > 0 && (
        <label className={label}>
          <span>{t("origin")}</span>
          <Select className={select} value={origin ?? ""} onChange={(event) => change({ origin: event.target.value })}>
            <option value="">{t("originAll")}</option>
            {origins.map((value) => <option key={value} value={value}>{tOrigin(`kind.${value}`)}</option>)}
          </Select>
        </label>
      )}
      <Button variant="ghost" aria-expanded={moreVisible} onClick={() => setMoreOpen(!moreVisible)}>{t("more")}</Button>
      {moreVisible && (
        <label className={label}>
          <span>{t("company")}</span>
          <Select className={select} value={companyId} onChange={(event) => change({ company: event.target.value })}>
            <option value="">{t("companyAll")}</option>
            {companies.map((company) => <option key={company.id} value={company.id}>{company.tradeName || company.legalName}</option>)}
          </Select>
        </label>
      )}
    </div>
  );

  return (
    <div className="notes-screen flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] text-text sm:text-[30px]">{t("title")}</h1>
        {wide ? actions : (
          <Button variant="secondary" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={16} aria-hidden />{t("filter")}</Button>
        )}
      </header>

      {!wide && filtersOpen && (
        <div className="flex flex-col gap-4 rounded-[12px] border border-border bg-[#101010] p-4">
          {filters}
          {actions}
        </div>
      )}

      <NeedsYou sales={pendingSales.sales} current={situation} revision={revision} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        {tabs.length > 0 && (
          <nav aria-label={t("tabsLabel")} className={cn("grid w-full gap-1 rounded-[10px] border border-border p-1 sm:flex sm:w-auto", tabs.length === 4 ? "grid-cols-4" : "grid-cols-3")}>
            {tabs.map((value) => {
              const active = tab === value;
              // A state or an origin the new tab does not have is dropped with the change.
              const keep = new URLSearchParams(params.toString());
              if (value === "all") keep.delete("type");
              else keep.set("type", value);
              if (!situationsFor(value, can).includes(keep.get("filter") ?? "")) keep.delete("filter");
              if (!originsFor(value).some((item) => item === keep.get("origin"))) keep.delete("origin");
              const query = keep.toString();
              return (
                <Link
                  key={value}
                  href={query ? `/app/invoices?${query}` : "/app/invoices"}
                  replace
                  scroll={false}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 min-w-0 flex-col items-center justify-center rounded-[7px] px-1 text-center text-[14px] leading-tight transition-colors sm:flex-row sm:gap-1.5 sm:px-3",
                    active ? "bg-[#ededec] font-semibold text-[#0a0a0a]" : "text-text-2 hover:bg-hover hover:text-text",
                  )}
                >
                  <span>{t(`tabs.${value}`)}</span>
                  {value !== "all" && <span className="text-[12px] font-normal sm:text-[14px]">{t(`acronym.${value}`)}</span>}
                </Link>
              );
            })}
          </nav>
        )}
        {wide && filters}
      </div>

      {goods && (
        <div className="flex flex-col gap-1 text-[13.5px] text-text-3">
          <p>
            {t("numbering")}{" "}
            <Link href="/app/nfe/number-gaps" className="inline-flex min-h-11 items-center text-text underline underline-offset-4">{t("gaps")}</Link>
          </p>
          <p role="note">{notice}</p>
        </div>
      )}

      {showingSales && <PendingSalesPanel sales={pendingSales.sales} loading={pendingSales.loading} failed={pendingSales.failed} quiet />}
      {situation === "scheduled" && <SchedulePanel />}
      {reviewable.length > 0 && <ManualReviewActions invoiceIds={reviewable} onDone={() => { reload(); setRevision((value) => value + 1); }} />}

      {!showingSales && (situation !== "scheduled" || rows.length > 0) && (
        <div className="overflow-hidden rounded-[12px] border border-border bg-[#101010]" aria-live="polite">
          {error !== null ? (
            <EmptyState tone="danger" icon={AlertTriangle} title={ti("loadFailed")} />
          ) : loading ? (
            <DataTableSkeleton label={tc("loading")} rows={4} />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={FileText}
              title={t(filtering ? "emptyFiltered" : "empty")}
              action={newNoteHref && !filtering ? <Link href={newNoteHref} className="btn btn-secondary">{t("emit")}</Link> : undefined}
            />
          ) : (
            <NotesTable rows={rows} showType={tab === "all"} caption={t("title")} onChanged={() => { reload(); setRevision((value) => value + 1); }} />
          )}
        </div>
      )}
      {!showingSales && hasMore && <Button variant="secondary" loading={loadingMore} onClick={() => void loadMore()}>{ti("loadMore")}</Button>}
    </div>
  );
}
