"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { officeCertificates, type OfficeCertificate, type ReplacedOfficeCertificate } from "@/lib/api";
import { daysLeft } from "@/lib/office";
import { useApiErrorText } from "@/lib/use-api-error";
import { CertificateUpload } from "@/components/dashboard/certificate-upload";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { formatDate } from "@/lib/i18n-helpers";

/** "Minha procuração": the office certificate(s) the companies issue with. Shown only in the office mode. */
export function OfficeCertificatesCard({ certificates, canManage, onChanged }: { certificates: OfficeCertificate[]; canManage: boolean; onChanged: () => void }) {
  const t = useTranslations("Office.certificates");
  const locale = useLocale();
  const apiError = useApiErrorText();
  const [dialog, setDialog] = useState<{ kind: "upload" } | { kind: "replace"; certificate: OfficeCertificate } | { kind: "remove"; certificate: OfficeCertificate } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());

  async function remove(certificate: OfficeCertificate) {
    setBusy(true); setError(null);
    try { await officeCertificates.remove(certificate.id); setDialog(null); setNotice(t("removed")); onChanged(); }
    catch (cause) { setError(apiError(cause, t("failed"))); }
    finally { setBusy(false); }
  }

  const done = (message: string) => { setDialog(null); setNotice(message); onChanged(); };
  const replaced = (result: ReplacedOfficeCertificate) => done([t("replaced", { count: result.movedCompanies }), result.holderChanged ? t("holderChanged") : ""].filter(Boolean).join(" "));

  return (
    <Card id="procuracao" data-testid="office-certificates" className="dash-in flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-medium text-text">{t("title")}</h2>
          <p className="mt-1 text-[13px] text-text-3">{t("subtitle")}</p>
        </div>
        {canManage && certificates.length === 0 && <Button variant="accent" onClick={() => setDialog({ kind: "upload" })}>{t("upload")}</Button>}
      </div>

      {certificates.length === 0 && <p className="text-[13.5px] text-text-3">{t("empty")}</p>}

      {certificates.map((certificate) => {
        const left = daysLeft(certificate.validUntil, now);
        const revoked = certificate.status === "revoked";
        const expired = certificate.status === "expired" || left < 0;
        return (
          <div key={certificate.id} className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
            <div className="flex min-w-0 items-start gap-3">
              <span aria-hidden className="mt-0.5 flex h-9 w-9 flex-none items-center justify-center rounded-[10px] border border-border-strong text-text-3"><KeyRound size={16} /></span>
              <div className="min-w-0">
                <p className="truncate text-[14px] text-text">{certificate.holderName}</p>
                <p className="text-[12.5px] text-text-3">{t("validUntil", { date: formatDate(certificate.validUntil, locale) })} · {t("companies", { count: certificate.companiesCount })}</p>
                <div className="mt-1.5">
                  {revoked ? <Badge variant="danger">{t("revoked")}</Badge> : expired ? <Badge variant="danger">{t("expired")}</Badge> : left <= 30 ? <Badge variant="warn">{t("expiresIn", { count: left })}</Badge> : <Badge variant="accent">{t("active")}</Badge>}
                </div>
              </div>
            </div>
            {canManage && (
              <div className="flex gap-2">
                <Button onClick={() => setDialog({ kind: "replace", certificate })}>{t("replace")}</Button>
                <Button variant="danger" onClick={() => { setError(null); setDialog({ kind: "remove", certificate }); }}>{t("remove")}</Button>
              </div>
            )}
          </div>
        );
      })}

      {notice && <p role="status" className="banner banner-ok">{notice}</p>}
      <p className="text-[12.5px] text-text-4">{t("note")}</p>

      <Modal open={dialog?.kind === "upload"} onClose={() => setDialog(null)} title={t("upload")}>
        <CertificateUpload<OfficeCertificate> upload={officeCertificates.create} note={t("noMatch")} onUploaded={() => done(t("uploaded"))} />
      </Modal>
      <Modal open={dialog?.kind === "replace"} onClose={() => setDialog(null)} title={t("replaceTitle", { name: dialog?.kind === "replace" ? dialog.certificate.holderName : "" })}>
        {dialog?.kind === "replace" && (
          <div className="flex flex-col gap-4">
            <p className="text-[13px] text-text-3">{t("replaceHint", { count: dialog.certificate.companiesCount })}</p>
            <CertificateUpload<ReplacedOfficeCertificate> upload={(body) => officeCertificates.replace(dialog.certificate.id, body)} note={t("noMatch")} submitLabel={t("replaceSubmit", { count: dialog.certificate.companiesCount })} onUploaded={replaced} />
          </div>
        )}
      </Modal>
      <Modal open={dialog?.kind === "remove"} onClose={() => { if (!busy) setDialog(null); }} title={t("removeTitle")}>
        {dialog?.kind === "remove" && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-text-3">{t("removeHint", { name: dialog.certificate.holderName })}</p>
            {error && <p role="alert" className="banner banner-danger">{error}</p>}
            <Button variant="danger" loading={busy} onClick={() => void remove(dialog.certificate)}>{t("remove")}</Button>
          </div>
        )}
      </Modal>
    </Card>
  );
}
