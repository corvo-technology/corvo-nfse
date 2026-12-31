"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable, DataTableSkeleton, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import {
  IMPLEMENTATION_STATUSES,
  platformAdmin,
  type ImplementationStatus,
  type PlatformImplementationPage,
  type PlatformImplementationRequest as Request,
} from "@/lib/platform-admin";
import { useApiErrorText } from "@/lib/use-api-error";
import { cn } from "@/lib/utils";

type Filter = ImplementationStatus | "all";
type List = Pick<PlatformImplementationPage, "items" | "nextCursor" | "counts">;

const toList = ({ items, hasMore, nextCursor, counts }: PlatformImplementationPage): List => ({ items, nextCursor: hasMore ? nextCursor : null, counts });
const LINK = "inline-flex min-h-11 max-w-full items-center text-accent underline underline-offset-4 [overflow-wrap:anywhere]";

function phone(digits: string) {
  return digits.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
}

export default function AdminImplementationsPage() {
  const t = useTranslations("Admin.implementations");
  const tc = useTranslations("Common");
  const ta = useTranslations("Admin.common");
  const locale = useLocale();
  const apiError = useApiErrorText();
  const [filter, setFilter] = useState<Filter>("all");
  const [list, setList] = useState<List | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState<string[]>([]);
  const [removing, setRemoving] = useState<Request | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Answers that arrive after the filter changed belong to another list.
  const generation = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    platformAdmin.implementationRequests({ status: filter === "all" ? undefined : filter }, controller.signal).then(
      (page) => { setList(toList(page)); setFailed(false); setLoading(false); },
      () => { if (!controller.signal.aborted) { setFailed(true); setLoading(false); } },
    );
    return () => { controller.abort(); generation.current += 1; };
  }, [filter, attempt]);

  const choose = (next: Filter) => {
    if (next === filter) return;
    setError(null);
    setFailed(false);
    setLoadingMore(false);
    // Keeps the counts on the buttons while the rows of the new filter load.
    setList((current) => current && { ...current, items: [], nextCursor: null });
    setLoading(true);
    setFilter(next);
  };

  const loadMore = async () => {
    if (!list?.nextCursor || loadingMore) return;
    const started = generation.current;
    setLoadingMore(true);
    setError(null);
    try {
      const page = toList(await platformAdmin.implementationRequests({ status: filter === "all" ? undefined : filter, cursor: list.nextCursor }));
      if (started !== generation.current) return;
      setList((current) => current && { ...page, items: [...current.items, ...page.items] });
    } catch (cause) {
      if (started === generation.current) setError(apiError(cause, t("loadFailed")));
    } finally {
      if (started === generation.current) setLoadingMore(false);
    }
  };

  const patch = useCallback((id: string, status: ImplementationStatus) =>
    setList((current) => current && { ...current, items: current.items.map((item) => (item.id === id ? { ...item, status } : item)) }), []);

  const changeStatus = async (item: Request, status: ImplementationStatus) => {
    const started = generation.current;
    setError(null);
    setSaving((ids) => [...ids, item.id]);
    patch(item.id, status);
    try {
      await platformAdmin.implementationSetStatus(item.id, status);
      if (started !== generation.current) return;
      setList((current) => current && {
        ...current,
        // Under a status filter the request leaves the list it no longer belongs to.
        items: filter === "all" ? current.items : current.items.filter((row) => row.id !== item.id),
        counts: { ...current.counts, [item.status]: current.counts[item.status] - 1, [status]: current.counts[status] + 1 },
      });
    } catch (cause) {
      patch(item.id, item.status);
      setError(apiError(cause, t("actionFailed")));
    } finally {
      setSaving((ids) => ids.filter((id) => id !== item.id));
    }
  };

  // While the deletion is on its way the dialog stays, so its answer is seen.
  const close = () => { if (!busy) { setRemoving(null); setError(null); } };

  const remove = async () => {
    if (!removing || busy) return;
    setBusy(true);
    setError(null);
    try {
      await platformAdmin.implementationRemove(removing.id);
      setList((current) => current && {
        ...current,
        items: current.items.filter((item) => item.id !== removing.id),
        counts: { ...current.counts, [removing.status]: current.counts[removing.status] - 1 },
      });
      setRemoving(null);
    } catch (cause) {
      setError(apiError(cause, t("actionFailed")));
    } finally {
      setBusy(false);
    }
  };

  const date = new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { dateStyle: "short", timeStyle: "short" });
  const notGiven = <span className="text-text-3">{t("notGiven")}</span>;

  // Everything the person typed is rendered as text: never as HTML.
  const columns: Column<Request>[] = [
    {
      id: "company", header: t("columns.company"), primary: true,
      cell: (r) => (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="[overflow-wrap:anywhere]">{r.company}</span>
          <time dateTime={r.createdAt} className="text-[12px] font-normal text-text-3">{date.format(new Date(r.createdAt))}</time>
        </span>
      ),
    },
    {
      id: "contact", header: t("columns.contact"),
      cell: (r) => (
        <span className="flex min-w-0 flex-col items-end md:items-start">
          <span className="[overflow-wrap:anywhere]">{r.name}</span>
          <a className={LINK} href={`mailto:${encodeURIComponent(r.email).replace("%40", "@")}`}>{r.email}</a>
          {r.whatsapp && (
            <a className={cn(LINK, "whitespace-nowrap")} href={`https://wa.me/55${r.whatsapp.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer">
              {t("whatsapp", { number: phone(r.whatsapp) })}
            </a>
          )}
        </span>
      ),
    },
    { id: "issues", header: t("columns.issues"), cell: (r) => r.issues.map((id) => t(`issueOptions.${id}`)).join(", ") },
    { id: "volume", header: t("columns.volume"), cell: (r) => (r.volume ? t(`volumeOptions.${r.volume}`) : notGiven) },
    { id: "server", header: t("columns.server"), cell: (r) => (r.server ? t(`serverOptions.${r.server}`) : notGiven) },
    {
      id: "status", header: t("columns.status"),
      cell: (r) => (
        <Select
          aria-label={t("changeStatus", { company: r.company })}
          value={r.status}
          disabled={saving.includes(r.id)}
          onChange={(event) => void changeStatus(r, event.target.value as ImplementationStatus)}
          className="min-h-11 min-w-36"
        >
          {IMPLEMENTATION_STATUSES.map((status) => <option key={status} value={status}>{t(`statuses.${status}`)}</option>)}
        </Select>
      ),
    },
    {
      id: "actions", header: t("columns.actions"), action: true, align: "right",
      cell: (r) => (
        <Button variant="danger" className="min-h-11" aria-label={t("deleteLabel", { company: r.company })} disabled={saving.includes(r.id)} onClick={() => { setError(null); setRemoving(r); }}>
          {t("delete")}
        </Button>
      ),
    },
  ];

  const total = list ? IMPLEMENTATION_STATUSES.reduce((sum, status) => sum + list.counts[status], 0) : 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} subtitle={t("subtitle")} />

      <div role="group" aria-label={t("filterLabel")} className="flex flex-wrap gap-2">
        {([...IMPLEMENTATION_STATUSES, "all"] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => choose(key)}
            className={cn(
              "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-[13.5px] transition-colors",
              filter === key ? "border-accent-border bg-accent-surface text-text" : "border-border text-text-3 hover:text-text",
            )}
          >
            {key === "all" ? t("all") : t(`statuses.${key}`)}
            {list && <span className="tabular-nums">{key === "all" ? total : list.counts[key]}</span>}
          </button>
        ))}
      </div>

      {error && !removing && <p role="alert" className="banner banner-danger">{error}</p>}

      <Card className="ph-no-capture overflow-hidden">
        {failed ? (
          <EmptyState tone="danger" title={t("loadFailed")} action={<Button variant="secondary" className="min-h-11" onClick={() => { setFailed(false); setLoading(true); setAttempt((n) => n + 1); }}>{t("retry")}</Button>} />
        ) : !list || loading ? (
          <DataTableSkeleton label={t("title")} />
        ) : list.items.length === 0 && !list.nextCursor ? (
          <EmptyState title={filter === "all" ? t("empty") : t("emptyFiltered")} />
        ) : (
          <DataTable columns={columns} rows={list.items} rowKey={(r) => r.id} caption={t("title")} />
        )}
        {!failed && !loading && list?.nextCursor && (
          <div className="flex justify-center border-t border-border p-3">
            <Button variant="secondary" className="min-h-11" onClick={loadMore} loading={loadingMore}>{ta("loadMore")}</Button>
          </div>
        )}
      </Card>

      <Modal open={removing !== null} onClose={close} title={t("deleteTitle")}>
        {removing && (
          <div className="ph-no-capture flex flex-col gap-4">
            <p className="text-[13.5px] text-text-2 [overflow-wrap:anywhere]">{t("deleteBody", { company: removing.company })}</p>
            {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" className="min-h-11" onClick={close} disabled={busy}>{tc("cancel")}</Button>
              <Button variant="danger" className="min-h-11" onClick={() => void remove()} loading={busy}>{t("deleteConfirm")}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
