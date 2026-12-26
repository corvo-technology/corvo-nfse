"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

/** A note refused because the company did not give the office a power of attorney for NFS-e (error NFSE_PROXY_NOT_AUTHORIZED). */
export function ProxyRejectionHint({ companyId }: { companyId: string }) {
  const t = useTranslations("Office.rejection");
  return (
    <div role="note" data-testid="proxy-rejection-hint" className="banner banner-warn flex flex-col gap-1.5">
      <p><strong>{t("title")}</strong></p>
      <p>{t("body")}</p>
      <p>{t("retry")}</p>
      <p><Link href={`/app/companies/${companyId}#certificado-escritorio`} className="underline underline-offset-2">{t("link")}</Link></p>
    </div>
  );
}
