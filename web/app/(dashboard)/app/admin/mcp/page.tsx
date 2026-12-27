"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ApiError } from "@/lib/api";
import { platformAdmin, type PlatformMcpConnection } from "@/lib/platform-admin";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable, DataTableSkeleton, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";

/** Connections of the administrative MCP, each with a button to revoke it. */
export default function AdminMcpPage() {
  const t = useTranslations("Admin.mcp");
  const tc = useTranslations("Admin.common");
  const locale = useLocale();
  const [rows, setRows] = useState<PlatformMcpConnection[] | null>(null);
  const [failure, setFailure] = useState<"off" | "load" | null>(null);
  const [revoking, setRevoking] = useState<PlatformMcpConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [revokeFailed, setRevokeFailed] = useState(false);

  const load = useCallback(
    (signal?: AbortSignal) =>
      platformAdmin.mcpConnections(signal).then(
        (found) => { setRows(found); setFailure(null); },
        (cause: unknown) => {
          // With the server switched off the API answers 404.
          if (!signal?.aborted) setFailure(cause instanceof ApiError && cause.status === 404 ? "off" : "load");
        },
      ),
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const revoke = async () => {
    if (!revoking || busy) return;
    setBusy(true);
    setRevokeFailed(false);
    try {
      await platformAdmin.mcpRevoke(revoking.id);
      setRevoking(null);
      await load();
    } catch {
      setRevokeFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const when = (value: string | null) => (value ? new Date(value).toLocaleString(locale === "pt" ? "pt-BR" : "en-US") : tc("never"));
  const columns: Column<PlatformMcpConnection>[] = [
    { id: "app", header: t("columns.app"), primary: true, cell: (c) => c.clientName },
    { id: "scopes", header: t("columns.scopes"), cell: (c) => c.scopes.join(", ") },
    { id: "created", header: t("columns.created"), cell: (c) => when(c.createdAt) },
    { id: "expires", header: t("columns.expires"), cell: (c) => when(c.expiresAt) },
    { id: "used", header: t("columns.used"), cell: (c) => when(c.lastUsedAt) },
    { id: "status", header: t("columns.status"), cell: (c) => t(`status.${c.status}`) },
    {
      id: "revoke", header: "",
      cell: (c) => c.status === "active"
        ? <Button variant="secondary" onClick={() => { setRevokeFailed(false); setRevoking(c); }}>{t("revoke")}</Button>
        : null,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} />
      <Card className="overflow-hidden">
        {failure === "off" ? (
          <EmptyState title={t("off")} />
        ) : failure === "load" ? (
          <EmptyState tone="danger" title={tc("loadFailed")} />
        ) : rows === null ? (
          <DataTableSkeleton label={t("title")} />
        ) : rows.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : (
          <DataTable columns={columns} rows={rows} rowKey={(c) => c.id} caption={t("title")} />
        )}
      </Card>
      <Modal open={revoking !== null} onClose={() => { if (!busy) setRevoking(null); }} title={t("revokeTitle")}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-text-3">{revoking ? t("revokeBody", { name: revoking.clientName }) : ""}</p>
          {revokeFailed && <p role="alert" className="banner banner-danger">{t("revokeFailed")}</p>}
          <Button loading={busy} disabled={busy} onClick={() => void revoke()}>{t("revokeConfirm")}</Button>
        </div>
      </Modal>
    </div>
  );
}
