"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { platformAdmin, type PlatformHealth, type PlatformHealthFinding } from "@/lib/platform-admin";

const KNOWN_CODES = [
  "pix_pago_nao_liberado", "checkout_com_erro", "assinatura_inconsistente", "webhook_entrada_falhando",
  "integracao_precisa_atencao", "nota_travada", "rejeicao_subindo", "fila_emissao_parada", "certificado_vencendo", "uso_justo_ultrapassado",
  "lista_municipios_desatualizada",
];
const PROVIDERS = ["stripe", "woovi"];

function FindingList({ title, items, emptyText, resolved }: { title: string; items: PlatformHealthFinding[]; emptyText: string; resolved?: boolean }) {
  const t = useTranslations("Admin.health");
  const locale = useLocale();
  const when = (value: string) =>
    new Date(value).toLocaleString(locale === "pt" ? "pt-BR" : "en-US", { dateStyle: "short", timeStyle: "short" });
  const target = (key: string) =>
    key === "global" ? t("targetGlobal") : PROVIDERS.includes(key) ? t("targetProvider", { id: key }) : t("targetWorkspace", { id: key });

  return (
    <section aria-label={title}>
      <Card className="overflow-hidden">
        <h2 className="border-b border-border px-5 py-3.5 text-[15px] font-semibold text-text">{title}</h2>
        {items.length === 0 ? (
          <p className="px-5 py-6 text-[13.5px] text-text-3">{emptyText}</p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => {
              const known = KNOWN_CODES.includes(item.code);
              return (
                <li key={item.id} className="px-5 py-3.5 text-[13.5px]">
                  <p className="font-medium text-text">{known ? t(`codes.${item.code}.title`) : t("unknownCode", { code: item.code })}</p>
                  {known && <p className="mt-0.5 text-text-2">{t(`codes.${item.code}.help`)}</p>}
                  <p className="mt-1 text-text-3">
                    {t("target")}: {target(item.targetKey)} · {t("records", { count: item.count })}
                  </p>
                  <p className="text-text-3">
                    {t("since", { date: when(item.firstSeenAt) })} ·{" "}
                    {resolved && item.resolvedAt ? t("resolvedAt", { date: when(item.resolvedAt) }) : t("lastSeen", { date: when(item.lastSeenAt) })}
                  </p>
                  {item.ids.length > 0 && (
                    <p className="mt-1 break-all font-mono text-[12px] text-text-3">{t("ids", { ids: item.ids.slice(0, 5).join(", ") })}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </section>
  );
}

/** Admin "Saúde": the problems the watchdog found (open) and the ones it saw go away in the last 24 hours. */
export default function AdminHealthPage() {
  const t = useTranslations("Admin.health");
  const [data, setData] = useState<PlatformHealth | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    platformAdmin.health(controller.signal).then(setData, () => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} />
      {failed ? (
        <EmptyState tone="danger" title={t("loadFailed")} />
      ) : !data ? (
        <div role="status" aria-busy="true" className="flex flex-col gap-3">
          <Skeleton className="h-24" /><Skeleton className="h-24" />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {!data.monitorEnabled && (
            <Card className="p-5">
              <p role="status" className="text-[14px] font-medium text-text">{t("off")}</p>
              <p className="mt-1 text-[13.5px] text-text-3">{t("offHelp")}</p>
            </Card>
          )}
          {data.open.length === 0 && data.monitorEnabled ? (
            <Card className="p-5">
              <p className="text-[15px] font-semibold text-text">{t("none")}</p>
              <p className="mt-1 text-[13.5px] text-text-3">{t("noneHelp")}</p>
            </Card>
          ) : (
            data.open.length > 0 && <FindingList title={t("open")} items={data.open} emptyText={t("none")} />
          )}
          <FindingList title={t("resolved")} items={data.resolvedLast24h} emptyText={t("noneResolved")} resolved />
        </div>
      )}
    </div>
  );
}
