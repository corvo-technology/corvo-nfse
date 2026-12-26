"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { PayoutDialog } from "@/components/referrals/payout-dialog";
import { ReferralLinkCard } from "@/components/referrals/link-card";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable, DataTableSkeleton, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { REFERRAL_TERMS_PATH, rateMessageKey } from "@/lib/referral-pages";
import {
  formatBrl,
  formatDay,
  referrals,
  type CommissionStatus,
  type PayoutStatus,
  type ReferralCommission,
  type ReferralPayout,
  type ReferralSummary,
} from "@/lib/referrals";

/** With the program off the public page is gone: the dashboard keeps its own copy. */
const PANEL_TERMS_HREF = "/app/referrals/terms";

const COMMISSION_BADGE: Record<CommissionStatus, BadgeVariant> = {
  pending: "warn",
  available: "accent",
  in_payout: "info",
  received: "gray",
  cancelled: "danger",
};
const PAYOUT_BADGE: Record<PayoutStatus, BadgeVariant> = { requested: "warn", paid: "accent", rejected: "danger" };
const STEPS = ["send", "signup", "pay", "receive"] as const;

function Stat({ label, value, note, children }: { label: string; value: string; note: string; children?: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-2 p-5">
      <p className="eyebrow text-text-4">{label}</p>
      <p className="text-[30px] font-semibold leading-none tracking-tight">{value}</p>
      <p className="text-[13px] text-text-3">{note}</p>
      {children}
    </Card>
  );
}

export default function ReferralsPage() {
  const t = useTranslations("Referrals");
  const locale = useLocale();
  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [commissions, setCommissions] = useState<ReferralCommission[]>([]);
  const [payouts, setPayouts] = useState<ReferralPayout[]>([]);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [nextSummary, nextCommissions, nextPayouts] = await Promise.all([
        referrals.summary(signal),
        referrals.commissions(signal),
        referrals.payouts(signal),
      ]);
      setSummary(nextSummary);
      setCommissions(nextCommissions);
      setPayouts(nextPayouts);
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

  if (!summary) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("title")} />
        <Card>{failed ? <EmptyState tone="danger" title={t("loadFailed")} action={<Button variant="secondary" onClick={() => load()}>{t("retry")}</Button>} /> : <DataTableSkeleton label={t("title")} />}</Card>
      </div>
    );
  }

  const { rules, balance } = summary;
  const termsHref = rules.enabled ? `/${locale}${REFERRAL_TERMS_PATH}` : PANEL_TERMS_HREF;
  const money = (cents: number) => formatBrl(cents, locale);
  const rates = {
    first: rules.firstPaymentPercent,
    recurring: rules.recurringPercent,
    months: rules.commissionMonths,
    days: rules.holdDays,
    // Whole amounts read without cents in the steps ("R$ 20").
    minimum: money(rules.minPayoutCents).replace(/[.,]00$/, ""),
  };
  const missing = rules.minPayoutCents - balance.availableCents;
  const canAsk = !balance.hasOpenPayout && missing <= 0 && (summary.termsAccepted || !rules.enabled);
  const blocked = balance.hasOpenPayout
    ? t("balance.openPayout")
    : missing > 0
      ? t("balance.missing", { amount: money(missing) })
      : !canAsk
        ? t("balance.acceptFirst")
        : null;

  const commissionColumns: Column<ReferralCommission>[] = [
    { id: "name", header: t("commissions.referred"), primary: true, cell: (c) => <span className="ph-no-capture">{c.name ?? t("commissions.unnamed")}</span> },
    { id: "kind", header: t("commissions.purchase"), cell: (c) => t(`commissions.kind.${c.kind}`) },
    { id: "date", header: t("commissions.date"), cell: (c) => formatDay(c.paidAt, locale) },
    { id: "amount", header: t("commissions.amount"), align: "right", cell: (c) => <span className={c.status === "cancelled" ? "text-text-4 line-through" : undefined}>{money(c.amountCents)}</span> },
    {
      id: "status", header: t("commissions.status"),
      cell: (c) => <Badge variant={COMMISSION_BADGE[c.status]}>{t(`commissions.statuses.${c.status}`, { date: formatDay(c.availableAt, locale, true) })}</Badge>,
    },
  ];
  const payoutColumns: Column<ReferralPayout>[] = [
    { id: "when", header: t("payouts.requestedAt"), primary: true, cell: (p) => formatDay(p.requestedAt, locale) },
    { id: "key", header: t("payouts.pixKey"), cell: (p) => <span className="ph-no-capture font-mono text-[12.5px]">{p.pixKeyMask}</span> },
    { id: "amount", header: t("payouts.amount"), align: "right", cell: (p) => money(p.amountCents) },
    {
      id: "status", header: t("payouts.status"),
      cell: (p) => (
        <span className="inline-flex flex-col items-end gap-1 md:items-start">
          <Badge variant={PAYOUT_BADGE[p.status]}>
            {p.status === "paid" && p.decidedAt ? t("payouts.paidOn", { date: formatDay(p.decidedAt, locale, true) }) : t(`payouts.statuses.${p.status}`)}
          </Badge>
          {p.rejectReason && <span className="text-[12px] text-text-3">{p.rejectReason}</span>}
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} subtitle={rules.enabled ? t(rateMessageKey(rules, "subtitle"), rates) : t("disabled")} />
      {failed && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-[13px] text-danger">
          <span>{t("reloadFailed")}</span>
          <Button variant="secondary" size="sm" onClick={() => load()}>{t("retry")}</Button>
        </div>
      )}

      {rules.enabled && (
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="text-[16px] font-semibold">{t("linkTitle")}</h2>
          <ReferralLinkCard
            code={summary.code}
            termsVersion={rules.termsVersion}
            termsHref={termsHref}
            onAccepted={(code) => setSummary((current) => current && { ...current, code, participant: true, termsAccepted: true })}
          />
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Stat label={t("balance.available")} value={money(balance.availableCents)} note={balance.availableCents < 0 ? t("balance.debt") : t("balance.availableNote")}>
          <Button variant="accent" className="mt-1 self-start" disabled={!canAsk} onClick={() => setAsking(true)}>{t("balance.ask")}</Button>
          {blocked && <p className="text-[12.5px] text-text-3">{blocked}</p>}
        </Stat>
        <Stat label={t("balance.pending")} value={money(balance.pendingCents)} note={t("balance.pendingNote", rates)} />
        <Stat label={t("balance.paid")} value={money(balance.paidCents)} note={t("balance.paidNote", { count: balance.paidCount })} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-1">
          <h2 className="text-[16px] font-semibold">{t("commissions.title")}</h2>
          <p className="text-[13px] text-text-3">{t("commissions.counts", { signups: summary.signups, paying: summary.paying })}</p>
        </div>
        {commissions.length === 0 ? (
          <EmptyState title={t(rules.enabled && summary.signups === 0 ? "commissions.noSignups" : "commissions.empty")} />
        ) : (
          <DataTable columns={commissionColumns} rows={commissions} rowKey={(c) => c.id} caption={t("commissions.title")} />
        )}
      </Card>

      <Card className="overflow-hidden">
        <h2 className="px-5 pt-4 pb-1 text-[16px] font-semibold">{t("payouts.title")}</h2>
        {payouts.length === 0 ? (
          <EmptyState title={t("payouts.empty")} />
        ) : (
          <DataTable columns={payoutColumns} rows={payouts} rowKey={(p) => p.id} caption={t("payouts.title")} />
        )}
      </Card>

      <section aria-labelledby="referral-how" className="flex flex-col gap-3">
        <h2 id="referral-how" className="text-[16px] font-semibold">{t("how.title")}</h2>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {STEPS.map((step) => (
            <li key={step}>
              <Card className="h-full p-4">
                <p className="text-[14px] font-medium">{t(`how.${step}.title`)}</p>
                <p className="mt-1.5 text-[13px] text-text-3">{t(step === "pay" ? rateMessageKey(rules, "how.pay.body") : `how.${step}.body`, rates)}</p>
              </Card>
            </li>
          ))}
        </ul>
        <p className="text-[13px]">
          <Link href={termsHref} className="text-accent underline underline-offset-2">{t("termsLink")}</Link>
        </p>
      </section>

      {asking && (
        <PayoutDialog
          summary={summary}
          termsHref={termsHref}
          onClose={() => setAsking(false)}
          onRequested={() => { setAsking(false); void load(); }}
        />
      )}
    </div>
  );
}
