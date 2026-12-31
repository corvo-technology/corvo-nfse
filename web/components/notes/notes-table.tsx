"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { timeAgo } from "@/lib/i18n-helpers";
import { SkipNoteButton } from "@/components/notes/skip-note-button";
import { canCancelInvoice } from "@/lib/invoice-cancellation";
import { formatIssueDay, isScheduled } from "@/lib/invoice-schedule";
import { noteAction, noteHref, type NoteRow } from "@/lib/notes";
import { useMediaQuery } from "@/lib/use-media-query";
import { useInvoiceErrorText } from "@/lib/use-api-error";
import type { InvoiceStatus } from "@/lib/types";

const TONE: Record<string, string> = {
  authorized: "text-accent",
  queued: "text-info",
  processing: "text-info",
  rejected: "text-danger",
  denied: "text-danger",
  failed: "text-danger",
  cancelled: "text-text-2",
  discarded: "text-text-2",
};

/** The notes: a table on wide screens, a list whose whole line opens the note on phones. */
export function NotesTable({ rows, showType, caption, onChanged }: { rows: NoteRow[]; showType: boolean; caption: string; onChanged: () => void }) {
  const t = useTranslations("Notes");
  const ti = useTranslations("Invoices");
  const tn = useTranslations("Nfe.status");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const invoiceError = useInvoiceErrorText();
  const { can } = useAuth();
  const wide = useMediaQuery("(min-width: 768px)");
  const money = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { style: "currency", currency: "BRL" });

  const name = (note: NoteRow) => note.customerName || ti("anonymousCustomer");
  const what = (note: NoteRow) => (note.itemCount > 1 ? t("items", { count: note.itemCount }) : note.description);
  const scheduled = (note: NoteRow) => note.type === "nfse" && isScheduled({ status: note.status as InvoiceStatus, scheduledFor: note.scheduledFor });
  const state = (note: NoteRow) => (scheduled(note) ? t("goesOut", { date: formatIssueDay(note.scheduledFor!, locale) }) : note.type === "nfse" ? ti(`status.${note.status}`) : tn(note.status));
  const tone = (note: NoteRow) => (scheduled(note) ? "text-info" : (TONE[note.status] ?? "text-warn"));
  const skip = (note: NoteRow) => scheduled(note) && canCancelInvoice("queued", can("nfse.invoices.issue")) && <SkipNoteButton invoiceId={note.id} name={name(note)} onSkipped={onChanged} />;
  const refusal = (note: NoteRow) => (["rejected", "denied", "failed"].includes(note.status) && (note.errorMessage || note.errorCode) ? invoiceError(note.errorCode, note.errorMessage) : null);
  const when = (note: NoteRow) => <time dateTime={note.createdAt} title={new Date(note.createdAt).toLocaleString(locale === "pt" ? "pt-BR" : "en-US")}>{timeAgo(note.createdAt, tc)}</time>;

  if (!wide)
    return (
      <ul className="divide-y divide-border" aria-label={caption}>
        {rows.map((note) => (
          <li key={note.id}>
            <Link href={noteHref(note)} className="flex min-h-16 flex-col justify-center gap-1 px-4 py-3 transition-colors hover:bg-hover">
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-[15px] font-medium text-text">{name(note)}</span>
                <span className="flex-none text-[15px] tabular-nums text-text">{money.format(note.amount)}</span>
              </span>
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[13px] text-text-2">
                <span className={tone(note)}>{state(note)}</span>
                <span aria-hidden>·</span>
                <span>{t(`acronym.${note.type}`)}</span>
                <span aria-hidden>·</span>
                {when(note)}
              </span>
            </Link>
            {skip(note) && <div className="px-4 pb-2">{skip(note)}</div>}
          </li>
        ))}
      </ul>
    );

  const head = "px-4 py-3 text-left text-[13px] font-medium text-text-3 first:pl-5 last:pr-5";
  const cell = "px-4 py-3 align-middle first:pl-5 last:pr-5";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[14px] text-text">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={head}>{t("table.customer")}</th>
            {showType && <th scope="col" className={head}>{t("table.type")}</th>}
            <th scope="col" className={head}>{t("table.status")}</th>
            <th scope="col" className={`${head} !text-right`}>{t("table.amount")}</th>
            <th scope="col" className={head}>{t("table.when")}</th>
            <th scope="col" className={`${head} !text-right`}>{t("table.action")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((note) => {
            const action = noteAction(note, can);
            const reason = refusal(note);
            return (
              <tr key={note.id} className="row-hover border-t border-border">
                <td className={`${cell} w-full max-w-0`}>
                  <Link href={noteHref(note)} className="flex min-h-11 min-w-0 flex-col justify-center hover:text-accent">
                    <span className="truncate font-medium">{name(note)}</span>
                    {what(note) && <span className="truncate text-[13px] text-text-3">{what(note)}</span>}
                  </Link>
                  {reason && <p className="truncate text-[13px] text-danger" title={reason}>{reason}</p>}
                </td>
                {showType && (
                  <td className={`${cell} whitespace-nowrap`}>
                    <span className="block">{t(`kind.${note.type}`)}</span>
                    <span className="block text-[13px] text-text-3">{t(`acronym.${note.type}`)}</span>
                  </td>
                )}
                <td className={cell}>
                  <span className={`block whitespace-nowrap ${tone(note)}`}>{state(note)}</span>
                  {note.number !== null && <span className="block whitespace-nowrap text-[13px] text-text-3">{t("number", { number: note.number })}</span>}
                  {note.portalFlag && note.status === "authorized" && <span className="block text-[13px] text-warn">{ti(`portalFlag.${note.portalFlag}`)}</span>}
                </td>
                <td className={`${cell} whitespace-nowrap text-right tabular-nums`}>{money.format(note.amount)}</td>
                <td className={`${cell} whitespace-nowrap text-text-2`}>{when(note)}</td>
                <td className={`${cell} whitespace-nowrap text-right`}>
                  {skip(note) && <span className="mr-4">{skip(note)}</span>}
                  {action && <Link href={action.href} className="inline-flex min-h-11 items-center text-[14.5px] font-semibold text-accent hover:underline hover:underline-offset-4" aria-label={t(`${action.label}Label`, { name: name(note) })}>{t(action.label)}</Link>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
