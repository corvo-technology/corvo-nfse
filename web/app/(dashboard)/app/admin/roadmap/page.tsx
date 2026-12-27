"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable, DataTableSkeleton, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { ROADMAP_STATUSES, RoadmapItemForm, type RoadmapFormMode } from "@/components/admin/roadmap-item-form";
import { platformAdmin, type PlatformRoadmapInput, type PlatformRoadmapItem, type PlatformRoadmapStatus } from "@/lib/platform-admin";
import { useApiErrorText } from "@/lib/use-api-error";

type Editing = { mode: RoadmapFormMode; item?: PlatformRoadmapItem } | null;

export default function AdminRoadmapPage() {
  const t = useTranslations("Admin.roadmap");
  const tc = useTranslations("Admin.common");
  const apiError = useApiErrorText();
  const [items, setItems] = useState<PlatformRoadmapItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<PlatformRoadmapStatus | "all">("all");
  const [editing, setEditing] = useState<Editing>(null);

  useEffect(() => {
    const controller = new AbortController();
    platformAdmin.roadmapList(controller.signal).then(
      (list) => { setItems(list); setLoading(false); },
      () => { if (!controller.signal.aborted) { setFailed(true); setLoading(false); } },
    );
    return () => controller.abort();
  }, []);

  const replace = useCallback((updated: PlatformRoadmapItem) => setItems((current) => current.map((i) => (i.id === updated.id ? updated : i))), []);
  const fail = useCallback((e: unknown) => setError(apiError(e, t("actionFailed"))), [apiError, t]);

  const queue = useMemo(() => items.filter((i) => i.status === "pending"), [items]);
  const visible = useMemo(() => items.filter((i) => filter === "all" || i.status === filter), [items, filter]);

  const changeStatus = async (item: PlatformRoadmapItem, status: PlatformRoadmapStatus) => {
    setError(null);
    try { replace(await platformAdmin.roadmapUpdate(item.id, { status })); } catch (e) { fail(e); }
  };
  const remove = async (item: PlatformRoadmapItem) => {
    if (!window.confirm(t("deleteConfirm", { title: item.titlePt }))) return;
    setError(null);
    try { await platformAdmin.roadmapRemove(item.id); setItems((current) => current.filter((i) => i.id !== item.id)); } catch (e) { fail(e); }
  };
  const save = async (values: PlatformRoadmapInput) => {
    if (!editing) return;
    if (editing.mode === "create") {
      const created = await platformAdmin.roadmapCreate(values);
      setItems((current) => [created, ...current]);
    } else {
      replace(await platformAdmin.roadmapUpdate(editing.item!.id, values));
    }
    setEditing(null);
  };

  const columns: Column<PlatformRoadmapItem>[] = [
    {
      id: "title", header: t("columns.title"), primary: true,
      cell: (i) => (
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="break-words">{i.titlePt}</span>
          {i.suggested && <Badge variant="info" dot={false}>{t("suggested")}</Badge>}
        </span>
      ),
    },
    {
      id: "status", header: t("columns.status"),
      cell: (i) => (
        <Select aria-label={t("changeStatus", { title: i.titlePt })} value={i.status} onChange={(e) => void changeStatus(i, e.target.value as PlatformRoadmapStatus)} className="min-w-36">
          {ROADMAP_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
        </Select>
      ),
    },
    { id: "likes", header: t("columns.likes"), align: "right", cell: (i) => i.likes },
    { id: "workspaces", header: t("columns.workspaces"), align: "right", cell: (i) => i.workspaces },
    { id: "paying", header: t("columns.paying"), align: "right", cell: (i) => i.payingWorkspaces },
    {
      id: "actions", header: t("columns.actions"), action: true,
      cell: (i) => (
        <span className="flex items-center justify-end gap-2">
          {i.status === "launched" && <Button variant="secondary" size="sm" onClick={() => void changeStatus(i, "archived")}>{t("archive")}</Button>}
          {i.status === "archived" && i.launchedAt && <Button variant="secondary" size="sm" onClick={() => void changeStatus(i, "launched")}>{t("restore")}</Button>}
          <Button variant="secondary" size="sm" onClick={() => setEditing({ mode: "edit", item: i })}>{t("edit")}</Button>
          <Button variant="danger" size="sm" disabled={i.likes > 0} title={i.likes > 0 ? t("deleteBlocked") : undefined} onClick={() => void remove(i)}>{t("delete")}</Button>
        </span>
      ),
    },
  ];

  const formTitle = editing?.mode === "create" ? t("form.createTitle") : editing?.mode === "approve" ? t("form.approveTitle") : t("form.editTitle");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} subtitle={t("subtitle")} actions={<Button onClick={() => setEditing({ mode: "create" })}><Plus size={15} aria-hidden />{t("create")}</Button>} />
      {error && <p role="alert" className="banner banner-danger">{error}</p>}

      <section aria-labelledby="roadmap-queue" className="flex flex-col gap-3">
        <h2 id="roadmap-queue" className="text-[16px] font-semibold text-text">{t("queueTitle")}</h2>
        {loading ? (
          <DataTableSkeleton label={t("queueTitle")} />
        ) : failed ? (
          <EmptyState tone="danger" title={tc("loadFailed")} />
        ) : queue.length === 0 ? (
          <p className="text-[13.5px] text-text-3">{t("queueEmpty")}</p>
        ) : (
          <Card className="divide-y divide-border">
            {queue.map((i) => (
              <div key={i.id} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="break-words text-[14.5px] font-medium text-text">{i.titlePt}</p>
                  <p className="mt-1 whitespace-pre-line break-words text-[13px] text-text-3">{i.descriptionPt}</p>
                </div>
                <div className="flex flex-none gap-2">
                  <Button size="sm" onClick={() => setEditing({ mode: "approve", item: i })}>{t("approve")}</Button>
                  <Button size="sm" variant="secondary" onClick={() => void changeStatus(i, "declined")}>{t("decline")}</Button>
                </div>
              </div>
            ))}
          </Card>
        )}
      </section>

      <section aria-labelledby="roadmap-all" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="roadmap-all" className="text-[16px] font-semibold text-text">{t("listTitle")}</h2>
          <Select aria-label={t("filterLabel")} value={filter} onChange={(e) => setFilter(e.target.value as PlatformRoadmapStatus | "all")} className="w-auto min-w-40">
            <option value="all">{t("filterAll")}</option>
            {ROADMAP_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
          </Select>
        </div>
        <Card className="overflow-hidden">
          {loading ? (
            <DataTableSkeleton label={t("listTitle")} />
          ) : visible.length === 0 ? (
            <EmptyState title={t("empty")} />
          ) : (
            <DataTable columns={columns} rows={visible} rowKey={(i) => i.id} caption={t("listTitle")} />
          )}
        </Card>
      </section>

      <Modal open={editing !== null} onClose={() => setEditing(null)} title={formTitle} wide>
        {editing && <RoadmapItemForm key={`${editing.mode}-${editing.item?.id ?? "new"}`} mode={editing.mode} item={editing.item} onSubmit={save} onCancel={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}
