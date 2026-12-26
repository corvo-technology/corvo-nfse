"use client";

import Link from "next/link";
import { CalendarClock, CircleAlert, CircleCheck, CircleDashed, CircleSlash, Clock, type LucideIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth";
import { timeAgo } from "@/lib/i18n-helpers";
import { copyInvoiceHref } from "@/lib/invoice-copy";
import { invoiceHref } from "@/lib/invoice-href";
import { isScheduled } from "@/lib/invoice-schedule";
import type { Invoice } from "@/lib/types";
import { cn } from "@/lib/utils";

const ROWS = 5;

const STATUS: Record<Invoice["status"], { icon: LucideIcon; tone: string }> = {
  authorized: { icon: CircleCheck, tone: "text-accent" },
  processing: { icon: Clock, tone: "text-text-2" },
  queued: { icon: Clock, tone: "text-text-2" },
  rejected: { icon: CircleAlert, tone: "text-[#eda184]" },
  failed: { icon: CircleAlert, tone: "text-[#eda184]" },
  reconciliation_required: { icon: CircleDashed, tone: "text-warn" },
  retry_pending: { icon: CircleDashed, tone: "text-warn" },
  manual_review: { icon: CircleDashed, tone: "text-warn" },
  cancelling: { icon: CircleDashed, tone: "text-warn" },
  cancelled: { icon: CircleSlash, tone: "text-text-3" },
};

/** Whether the member may issue a note of the same kind (to fix or repeat one). */
export function canIssueLike(invoice: Pick<Invoice, "type">, can: (permission: string) => boolean): boolean {
  return can(invoice.type === "nfe" || invoice.type === "nfce" ? "nfe.documents.issue" : "nfse.invoices.issue");
}

const repeatHref = (invoice: Invoice) => (invoice.type === "nfe" || invoice.type === "nfce" ? `/app/nfe/new?from=${invoice.id}` : copyInvoiceHref(invoice.id));

/** The last five notes: a table from tablets up, a list of whole-row links on phones. */
export function RecentNotes({ invoices, loading, failed }: { invoices: Invoice[]; loading: boolean; failed: boolean }) {
  const t = useTranslations("AppHome.recent");
  const ti = useTranslations("Invoices");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const { can } = useAuth();
  const rows = invoices.slice(0, ROWS);
  const currency = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { style: "currency", currency: "BRL" });

  const name = (invoice: Invoice) => invoice.customerName || ti("anonymousCustomer");
  const detail = (invoice: Invoice) => invoice.serviceDescription || (invoice.type && invoice.type !== "nfse" ? ti(`noteType.${invoice.type}`) : "");
  const status = (invoice: Invoice) => {
    const scheduled = isScheduled(invoice);
    const { icon: Icon, tone } = scheduled ? { icon: CalendarClock, tone: "text-text-2" } : STATUS[invoice.status];
    return (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5">
        <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", tone)}>
          <Icon size={15} aria-hidden />
          {ti(scheduled ? "status.scheduled" : `status.${invoice.status}`)}
        </span>
        {invoice.nfseNumber != null && <span className="whitespace-nowrap text-text-3">{t("number", { number: String(invoice.nfseNumber) })}</span>}
      </span>
    );
  };
  const action = (invoice: Invoice) => {
    const fix = invoice.status === "rejected";
    if (!canIssueLike(invoice, can)) return null;
    return (
      <Link
        href={fix ? invoiceHref(invoice) : repeatHref(invoice)}
        aria-label={t(fix ? "fixNote" : "repeatNote", { name: name(invoice) })}
        className="inline-flex min-h-11 min-w-11 items-center justify-end font-medium text-text underline-offset-4 hover:underline"
      >
        {t(fix ? "fix" : "repeat")}
      </Link>
    );
  };

  return (
    <section aria-labelledby="recent-title" className="dash-in dash-in-2 overflow-hidden rounded-[12px] border border-border bg-[#101010]">
      <div className="flex items-center justify-between gap-3 px-4 py-2 sm:px-5">
        <h2 id="recent-title" className="text-[15px] font-medium text-text">{t("title")}</h2>
        <Link href="/app/invoices" className="inline-flex min-h-11 items-center text-[14px] text-text-2 hover:text-text">{t("viewAll")}</Link>
      </div>
      <div className="border-t border-border">
        {loading ? (
          <div className="flex flex-col gap-3 p-4 sm:p-5">
            {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-10" />)}
            <span className="sr-only">{tc("loading")}</span>
          </div>
        ) : failed || rows.length === 0 ? (
          <p className="p-4 text-[14px] text-text-3 sm:p-5">{t(failed ? "unavailable" : "empty")}</p>
        ) : (
          <>
            <table className="hidden w-full table-fixed text-left text-[14px] md:table">
              <thead>
                <tr className="text-[13px] text-text-3">
                  <th scope="col" className="w-[34%] py-2.5 pl-5 font-medium">{t("customer")}</th>
                  <th scope="col" className="w-[25%] px-3 py-2.5 font-medium">{t("status")}</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("amount")}</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">{t("when")}</th>
                  <th scope="col" className="w-24 py-2.5 pr-5 text-right font-medium">{t("action")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border border-t border-border">
                {rows.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="py-2 pl-5">
                      <Link href={invoiceHref(invoice)} className="flex min-h-11 min-w-0 flex-col justify-center hover:text-accent">
                        <span className="truncate text-text">{name(invoice)}</span>
                        {detail(invoice) && <span className="truncate text-[13px] text-text-3">{detail(invoice)}</span>}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{status(invoice)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-text">{currency.format(invoice.amount)}</td>
                    <td className="px-3 py-2 text-text-3">{timeAgo(invoice.createdAt, tc)}</td>
                    <td className="py-2 pr-5 text-right">{action(invoice)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-border md:hidden">
              {rows.map((invoice) => (
                <li key={invoice.id}>
                  <Link href={invoiceHref(invoice)} className="flex min-h-14 flex-col justify-center gap-1 px-4 py-3 hover:bg-hover">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-[15px] text-text">{name(invoice)}</span>
                      <span className="flex-none text-[15px] tabular-nums text-text">{currency.format(invoice.amount)}</span>
                    </span>
                    <span className="flex items-center justify-between gap-3 text-[13px]">
                      {status(invoice)}
                      <span className="flex-none text-text-3">{timeAgo(invoice.createdAt, tc)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
