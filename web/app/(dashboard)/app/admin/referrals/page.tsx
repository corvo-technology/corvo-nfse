"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable, DataTableSkeleton, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { formatBrl, formatDay, referralsAdmin, type AdminCommission, type AdminPayout, type AdminPayoutOverview } from "@/lib/referrals";
import { useApiErrorText } from "@/lib/use-api-error";

type ToPay = AdminPayoutOverview["toPay"][number];
type Pending =
  | { type: "paid"; payout: ToPay }
  | { type: "reject"; payout: ToPay }
  | { type: "cancel"; commission: AdminCommission };

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Card className="flex flex-col gap-2 p-5">
      <p className="eyebrow text-text-4">{label}</p>
      <p className="text-[28px] font-semibold leading-none tracking-tight">{value}</p>
      {note && <p className="text-[13px] text-text-3">{note}</p>}
    </Card>
  );
}

export default function AdminReferralsPage() {
  const t = useTranslations("Admin.referrals");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const apiError = useApiErrorText();
  const [overview, setOverview] = useState<AdminPayoutOverview | null>(null);
  const [commissions, setCommissions] = useState<AdminCommission[]>([]);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [nextOverview, nextCommissions] = await Promise.all([referralsAdmin.payouts(signal), referralsAdmin.commissions(signal)]);
      setOverview(nextOverview);
      setCommissions(nextCommissions);
      setFailed(false);
    } catch {
      if (!signal?.aborted) setFailed(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const money = (cents: number) => formatBrl(cents, locale);
  const person = (p: AdminPayout) => (
    <span className="flex min-w-0 flex-col">
      <span className="truncate">{p.name ?? p.email}</span>
      <span className="text-[12px] text-text-3">{t("payingReferrals", { count: p.payingReferrals })}</span>
    </span>
  );

  const reveal = async (id: string) => {
    setError(null);
    try {
      const { pixKey } = await referralsAdmin.revealPixKey(id);
      setKeys((current) => ({ ...current, [id]: pixKey }));
    } catch (cause) {
      setError(apiError(cause, t("actionFailed")));
    }
  };

  const open = (next: Pending) => { setReason(""); setError(null); setPending(next); };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pending || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.type === "paid") await referralsAdmin.markPaid(pending.payout.id);
      else if (pending.type === "reject") await referralsAdmin.reject(pending.payout.id, reason.trim());
      else await referralsAdmin.cancelCommission(pending.commission.id, reason.trim());
      setPending(null);
      await load();
    } catch (cause) {
      setError(apiError(cause, t("actionFailed")));
    } finally {
      setBusy(false);
    }
  };

  if (!overview) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("title")} />
        <Card>{failed ? <EmptyState tone="danger" title={t("loadFailed")} /> : <DataTableSkeleton label={t("title")} />}</Card>
      </div>
    );
  }

  const toPayColumns: Column<ToPay>[] = [
    { id: "person", header: t("columns.person"), primary: true, cell: person },
    {
      id: "key", header: t("columns.pixKey"),
      cell: (p) => (
        <span className="inline-flex flex-col items-end gap-1 md:items-start">
          <span className="break-all font-mono text-[12.5px]">{keys[p.id] ?? p.pixKeyMask}</span>
          {!keys[p.id] && !p.own && <button type="button" className="cursor-pointer text-[12px] text-accent underline underline-offset-2" onClick={() => reveal(p.id)}>{t("showKey")}</button>}
        </span>
      ),
    },
    { id: "when", header: t("columns.requestedAt"), cell: (p) => formatDay(p.requestedAt, locale) },
    {
      id: "amount", header: t("columns.amount"), align: "right",
      cell: (p) => (
        <span className="inline-flex flex-col items-end">
          {money(p.amountCents)}
          {p.refundedAfterRequest && <span className="text-[12px] text-danger">{t("refundedAfter")}</span>}
        </span>
      ),
    },
    {
      id: "actions", header: t("columns.actions"), action: true, align: "right",
      cell: (p) => p.own ? <span className="text-[12.5px] text-text-3">{t("own")}</span> : (
        <span className="inline-flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={() => open({ type: "reject", payout: p })}>{t("reject")}</Button>
          <Button variant="accent" size="sm" onClick={() => open({ type: "paid", payout: p })}>{t("markPaid")}</Button>
        </span>
      ),
    },
  ];
  const historyColumns: Column<AdminPayout>[] = [
    { id: "person", header: t("columns.person"), primary: true, cell: person },
    { id: "key", header: t("columns.pixKey"), cell: (p) => <span className="font-mono text-[12.5px]">{p.pixKeyMask}</span> },
    { id: "when", header: t("columns.requestedAt"), cell: (p) => formatDay(p.requestedAt, locale) },
    { id: "amount", header: t("columns.amount"), align: "right", cell: (p) => money(p.amountCents) },
    { id: "status", header: t("columns.status"), cell: (p) => <span className={p.status === "paid" ? "text-ok" : "text-danger"}>{t(`statuses.${p.status}`)}</span> },
    { id: "reason", header: t("columns.reason"), cell: (p) => p.rejectReason ?? "-" },
  ];
  const commissionColumns: Column<AdminCommission>[] = [
    { id: "referrer", header: t("columns.referrer"), primary: true, cell: (c) => c.referrerEmail ?? "-" },
    { id: "referred", header: t("columns.referred"), cell: (c) => c.referredEmail ?? "-" },
    { id: "when", header: t("columns.paidAt"), cell: (c) => `${formatDay(c.paidAt, locale)} · ${t(`methods.${c.method}`)}` },
    { id: "amount", header: t("columns.commission"), align: "right", cell: (c) => money(c.amountCents - c.reversedCents) },
    {
      id: "actions", header: t("columns.actions"), action: true, align: "right",
      cell: (c) => c.reversedCents >= c.amountCents
        ? <span className="text-[12.5px] text-text-3">{c.cancelReason ?? t("refunded")}</span>
        : <Button variant="secondary" size="sm" onClick={() => open({ type: "cancel", commission: c })}>{t("cancelCommission")}</Button>,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} subtitle={t("subtitle")} />
      <div className="grid gap-4 md:grid-cols-3">
        <Stat label={t("waiting")} value={money(overview.waitingCents)} note={t("waitingNote", { count: overview.waitingCount })} />
        <Stat label={t("paidThisMonth")} value={money(overview.paidThisMonthCents)} />
        <Stat label={t("pendingRelease")} value={money(overview.pendingReleaseCents)} />
      </div>
      {error && !pending && <p role="alert" className="text-[13px] text-danger">{error}</p>}

      <Card className="overflow-hidden">
        <h2 className="px-5 pt-4 pb-1 text-[16px] font-semibold">{t("toPay")}</h2>
        {overview.toPay.length === 0 ? <EmptyState title={t("emptyToPay")} /> : <DataTable columns={toPayColumns} rows={overview.toPay} rowKey={(p) => p.id} caption={t("toPay")} />}
      </Card>
      <Card className="overflow-hidden">
        <h2 className="px-5 pt-4 pb-1 text-[16px] font-semibold">{t("history")}</h2>
        {overview.history.length === 0 ? <EmptyState title={t("emptyHistory")} /> : <DataTable columns={historyColumns} rows={overview.history} rowKey={(p) => p.id} caption={t("history")} />}
      </Card>
      <Card className="overflow-hidden">
        <div className="px-5 pt-4 pb-1">
          <h2 className="text-[16px] font-semibold">{t("commissionsTitle")}</h2>
          <p className="mt-1 text-[13px] text-text-3">{t("commissionsHint")}</p>
        </div>
        {commissions.length === 0 ? <EmptyState title={t("emptyCommissions")} /> : <DataTable columns={commissionColumns} rows={commissions} rowKey={(c) => c.id} caption={t("commissionsTitle")} />}
      </Card>

      {pending && (
        <Modal open onClose={() => setPending(null)} title={t(`dialog.${pending.type}.title`)}>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <p className="text-[13.5px] text-text-2">
              {pending.type === "cancel"
                ? t("dialog.cancel.body", { amount: money(pending.commission.amountCents) })
                : t(`dialog.${pending.type}.body`, { amount: money(pending.payout.amountCents), person: pending.payout.name ?? pending.payout.email ?? "" })}
            </p>
            {pending.type !== "paid" && (
              <Field label={t("reason")} hint={t("reasonHint")}>
                {(control) => <Input {...control} value={reason} required minLength={5} maxLength={500} onChange={(event) => setReason(event.target.value)} />}
              </Field>
            )}
            {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => setPending(null)}>{tc("cancel")}</Button>
              <Button type="submit" variant={pending.type === "paid" ? "accent" : "danger"} loading={busy} disabled={pending.type !== "paid" && reason.trim().length < 5}>
                {t(`dialog.${pending.type}.confirm`)}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
