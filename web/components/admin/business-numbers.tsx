"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { formatBrl, platformAdmin, type PlatformBusiness } from "@/lib/platform-admin";

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <Card className="p-5">
        <h2 className="text-[15px] font-semibold text-text">{title}</h2>
        <div className="mt-4 space-y-5">{children}</div>
      </Card>
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[12.5px] text-text-3">{label}</p>
      <p className="mt-0.5 text-[22px] font-semibold tabular-nums text-text">{value}</p>
      {note && <p className="mt-0.5 text-[12px] text-text-3">{note}</p>}
    </div>
  );
}

/** Top of the admin overview: this month's subscribers, revenue and invoices. The billing block only exists with billing on. */
export function BusinessNumbers() {
  const t = useTranslations("Admin.business");
  const locale = useLocale();
  const [data, setData] = useState<PlatformBusiness | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    platformAdmin.business(controller.signal).then(setData, () => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  if (failed) return <p role="alert" className="text-[14px] text-danger">{t("loadFailed")}</p>;
  if (!data) return null;

  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  const { billing, documents } = data;
  const docRows = [
    ["nfse", documents.nfse],
    ["nfe", documents.nfe],
    ["nfce", documents.nfce],
  ] as const;

  return (
    <div className="space-y-6">
      {billing && (
        <Block title={t("title")}>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={t("subscribers")} value={number(billing.activeSubscribers.total)} />
            <Stat label={t("mrr")} value={formatBrl(billing.mrrCents, locale)} note={t("mrrNote")} />
            <Stat label={t("revenue")} value={formatBrl(billing.revenueThisMonthCents, locale)} />
            <Stat label={t("abandoned")} value={number(billing.abandonedCheckouts)} note={t("abandonedNote")} />
            <Stat label={t("newMonth")} value={number(billing.newThisMonth)} />
            <Stat label={t("canceled")} value={number(billing.canceledThisMonth)} />
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <h3 className="text-[13px] font-medium text-text-2">{t("byPlan")}</h3>
              {billing.activeSubscribers.byPlan.length === 0 ? (
                <p className="mt-1 text-[13.5px] text-text-3">{t("noPlan")}</p>
              ) : (
                <ul className="mt-1 text-[13.5px] text-text">
                  {billing.activeSubscribers.byPlan.map((row) => (
                    <li key={row.planSlug} className="flex justify-between gap-4 py-0.5">
                      <span className="capitalize">{row.planSlug}</span>
                      <span className="tabular-nums">{number(row.count)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="text-[13px] font-medium text-text-2">{t("byMethod")}</h3>
              <ul className="mt-1 text-[13.5px] text-text">
                <li className="flex justify-between gap-4 py-0.5">
                  <span>{t("card")}</span>
                  <span className="tabular-nums">{number(billing.activeSubscribers.byMethod.card)}</span>
                </li>
                <li className="flex justify-between gap-4 py-0.5">
                  <span>{t("pix")}</span>
                  <span className="tabular-nums">{number(billing.activeSubscribers.byMethod.pix)}</span>
                </li>
              </ul>
            </div>
          </div>
        </Block>
      )}

      <Block title={t("docs")}>
        <div className="grid gap-5 sm:grid-cols-3">
          {docRows.map(([key, counts]) => (
            <div key={key} className="space-y-3">
              <h3 className="text-[13px] font-medium text-text-2">{t(key)}</h3>
              <Stat label={t("authorized")} value={number(counts.authorized)} />
              <Stat label={t("rejected")} value={number(counts.rejected)} />
            </div>
          ))}
        </div>
      </Block>
    </div>
  );
}
