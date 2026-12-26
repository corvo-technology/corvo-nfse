"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { companies, type OfficeCertificate } from "@/lib/api";
import { officeCertificateOf } from "@/lib/office";
import { useApiErrorText } from "@/lib/use-api-error";
import type { Certificate, Company } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatDate } from "@/lib/i18n-helpers";

type Choice = "own" | "proxy";

/** Office mode, on the company page: which certificate it issues with, the state of the power of attorney. */
export function CompanyCertificateCard({ company, office, officeFailed = false, ownCertificates, canManage, onChanged, onUploadOwn }: {
  company: Company;
  office: OfficeCertificate[];
  /** The list of office certificates could not be read: the company may well be on one, so nothing here can be trusted. */
  officeFailed?: boolean;
  /** The company's certificates as the API lists them: with the office mode, the shared one shows up here too. */
  ownCertificates: Certificate[];
  canManage: boolean;
  onChanged: (company: Company) => void;
  onUploadOwn: () => void;
}) {
  const t = useTranslations("Office.company");
  const locale = useLocale();
  const apiError = useApiErrorText();
  const current = officeCertificateOf(company.certificateId, office);
  const usable = office.filter((certificate) => certificate.status === "active");
  const ownActive = ownCertificates.find((certificate) => certificate.purpose === "company" && certificate.status === "active");
  // Untouched (null) follows the company and the list as they arrive; once the user picks, the pick stays.
  const [pickedChoice, setChoice] = useState<Choice | null>(null);
  const [pickedProxy, setProxyId] = useState<string | null>(null);
  const choice: Choice = pickedChoice ?? (current ? "proxy" : "own");
  const proxyId = pickedProxy ?? current?.id ?? usable[0]?.id ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    setError(null); setSaved(false);
    if (choice === "own" && !ownActive && !current) { onUploadOwn(); return; }
    setBusy(true);
    try {
      // Own: point to the company's own certificate; without one, `null` only detaches the office certificate.
      const certificateId = choice === "proxy" ? proxyId : ownActive?.id ?? null;
      onChanged(await companies.update(company.id, { certificateId }));
      setSaved(true);
      if (choice === "own" && !ownActive) onUploadOwn();
    } catch (cause) { setError(apiError(cause, t("failed"))); }
    finally { setBusy(false); }
  }

  const onProxy = Boolean(current);
  const dirty = choice !== (current ? "proxy" : "own") || (choice === "proxy" && proxyId !== current?.id);

  return (
    <Card id="certificado-escritorio" data-testid="company-office-card" className="flex flex-col gap-5 p-5">
      <div>
        <h2 className="text-base font-medium">{t("title")}</h2>
        <p className="mt-1 text-[13px] text-text-3">{t("subtitle")}</p>
      </div>

      <fieldset className="flex flex-col gap-3" disabled={!canManage || busy || officeFailed}>
        <legend className="sr-only">{t("title")}</legend>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3.5">
          <input type="radio" name="certificate-source" checked={choice === "own"} onChange={() => setChoice("own")} className="mt-1" />
          <span className="flex flex-col gap-0.5">
            <span className="text-[14px] text-text">{t("own")}</span>
            <span className="text-[12.5px] text-text-3">{ownActive ? t("ownHint", { date: formatDate(ownActive.validUntil, locale) }) : t("ownNone")}</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3.5">
          <input type="radio" name="certificate-source" checked={choice === "proxy"} onChange={() => setChoice("proxy")} disabled={usable.length === 0 && !current} className="mt-1" />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-[14px] text-text">{t("proxy")}</span>
            {usable.length === 0 && !current ? <span className="text-[12.5px] text-text-3">{t("proxyNone")}</span> : (
              <>
                <select aria-label={t("proxy")} className="field max-w-sm" value={proxyId} disabled={choice !== "proxy"} onChange={(event) => setProxyId(event.target.value)}>
                  {office.map((certificate) => <option key={certificate.id} value={certificate.id} disabled={certificate.status !== "active"}>{t("proxyOption", { name: certificate.holderName, date: formatDate(certificate.validUntil, locale) })}</option>)}
                </select>
                <span className="text-[12.5px] text-text-3">{t("proxyHint")}</span>
              </>
            )}
          </span>
        </label>
      </fieldset>

      {officeFailed && <p role="alert" className="banner banner-danger">{t("officeFailed")}</p>}
      {error && <p role="alert" className="banner banner-danger">{error}</p>}
      {saved && <p role="status" className="banner banner-ok">{t("saved")}</p>}
      {canManage && <div><Button variant="accent" loading={busy} disabled={!dirty || officeFailed} onClick={() => void save()}>{t("save")}</Button></div>}

      {onProxy && (
        <div data-testid="proxy-status" className="flex flex-col gap-1.5 border-t border-border pt-4">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-medium text-text">{t("status.title")}</h3>
            <Badge variant={company.proxyStatus === "ok" ? "accent" : company.proxyStatus === "problem" ? "danger" : "gray"}>{t(`status.${company.proxyStatus ?? "unknown"}`)}</Badge>
          </div>
          {company.proxyStatus === "ok" && company.proxyCheckedAt && <p className="text-[12.5px] text-text-3">{t("status.checked", { date: formatDate(company.proxyCheckedAt, locale) })}</p>}
          {company.proxyStatus === "problem" && <p className="text-[13px] text-text-2">{company.proxyLastError || t("status.problemHint")}</p>}
          {(company.proxyStatus ?? "unknown") === "unknown" && <p className="text-[12.5px] text-text-3">{t("status.unknownHint")}</p>}
        </div>
      )}

      <p data-testid="nfe-own-notice" className="banner banner-info">{t("nfeNotice")}</p>
    </Card>
  );
}
