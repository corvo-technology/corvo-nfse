"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Toggle } from "@/components/ui/toggle";
import { useToast } from "@/components/ui/toast";
import { integrations, type IntegrationRule, type IntegrationRuleInput } from "@/lib/api";
import { useApiErrorText } from "@/lib/use-api-error";
import { IssueTiming, SUGGESTED_ISSUE_AFTER_DAYS, parseIssueDays } from "./issue-timing";

interface ConnectionSettingsProps {
  connectionId: string;
  canManage: boolean;
}

const toInput = (rule: IntegrationRule): IntegrationRuleInput => ({
  externalProductId: rule.externalProductId,
  service: rule.service,
  sendEmail: rule.sendEmail,
  allowAnonymousCustomer: rule.allowAnonymousCustomer,
  cancelOnRefund: rule.cancelOnRefund,
  issueAfterDays: rule.issueAfterDays,
});

/** Edits the connection's default rule; rules created per product through the API are kept as they are. */
export function ConnectionSettings({ connectionId, canManage }: ConnectionSettingsProps) {
  const t = useTranslations("Integrations");
  const tc = useTranslations("Common");
  const apiError = useApiErrorText();
  const { success, error: toastError } = useToast();
  const [rules, setRules] = useState<IntegrationRule[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [sendEmail, setSendEmail] = useState(true);
  const [anonymous, setAnonymous] = useState(false);
  const [cancelOnRefund, setCancelOnRefund] = useState(false);
  const [later, setLater] = useState(false);
  const [days, setDays] = useState(String(SUGGESTED_ISSUE_AFTER_DAYS));
  const [saved, setSaved] = useState({ sendEmail: true, anonymous: false, cancelOnRefund: false, issueAfterDays: 0 });
  const [busy, setBusy] = useState(false);

  function adopt(list: IntegrationRule[]) {
    const main = list.find((rule) => rule.externalProductId === null);
    const values = { sendEmail: main?.sendEmail ?? true, anonymous: main?.allowAnonymousCustomer ?? false, cancelOnRefund: main?.cancelOnRefund ?? false, issueAfterDays: main?.issueAfterDays ?? 0 };
    setRules(list);
    setSaved(values);
    setSendEmail(values.sendEmail);
    setAnonymous(values.anonymous);
    setCancelOnRefund(values.cancelOnRefund);
    setLater(values.issueAfterDays > 0);
    setDays(String(values.issueAfterDays || SUGGESTED_ISSUE_AFTER_DAYS));
  }

  useEffect(() => {
    let alive = true;
    integrations.rules(connectionId).then((list) => { if (alive) adopt(list); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [connectionId]);

  if (failed) return <Card className="p-5"><p role="alert" className="text-[13.5px] text-danger">{t("detail.settings.loadError")}</p></Card>;
  if (rules === null) return <Card className="p-5"><p className="text-[13px] text-text-4">{tc("loading")}</p></Card>;

  const others = rules.filter((rule) => rule.externalProductId !== null);
  // Null while the field holds something that cannot be saved.
  const issueAfterDays = later ? parseIssueDays(days) : 0;
  const dirty = sendEmail !== saved.sendEmail || anonymous !== saved.anonymous || cancelOnRefund !== saved.cancelOnRefund || issueAfterDays !== saved.issueAfterDays;

  async function save() {
    if (issueAfterDays === null) return;
    const main = rules?.find((rule) => rule.externalProductId === null);
    // A description set through the API stays as it is; the page does not ask for one.
    const edited: IntegrationRuleInput = { externalProductId: null, service: { ...main?.service }, sendEmail, allowAnonymousCustomer: anonymous, cancelOnRefund, issueAfterDays };
    setBusy(true);
    try {
      await integrations.putRules(connectionId, [edited, ...others.map(toInput)]);
      adopt(await integrations.rules(connectionId));
      success(t("detail.settings.saved"));
    } catch (cause) {
      toastError(apiError(cause, String(cause)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-6" onSubmit={(e) => { e.preventDefault(); if (dirty) void save(); }}>
      <Card className="p-5">
        <IssueTiming later={later} days={days} onLaterChange={setLater} onDaysChange={setDays} disabled={!canManage} />
      </Card>
      <Card className="divide-y divide-border px-5">
        <div className="py-4">
          <Toggle switchPosition="right" checked={sendEmail} onChange={setSendEmail} disabled={!canManage} label={t("detail.settings.sendEmail")} />
        </div>
        <div className="py-4">
          <Toggle switchPosition="right" checked={anonymous} onChange={setAnonymous} disabled={!canManage} label={t("detail.settings.anonymous")} description={t("detail.settings.anonymousHint")} />
        </div>
        <div className="py-4">
          <Toggle switchPosition="right" checked={cancelOnRefund} onChange={setCancelOnRefund} disabled={!canManage} label={t("detail.settings.cancelOnRefund")} description={t("detail.settings.cancelOnRefundHint")} />
        </div>
      </Card>
      {others.length > 0 && <p className="text-[13px] text-text-3">{t("detail.settings.otherRules", { count: others.length })}</p>}
      {canManage && (
        <Button type="submit" variant="accent" className="min-h-11 w-full sm:w-auto sm:self-end" disabled={!dirty || issueAfterDays === null} loading={busy}>{t("detail.settings.save")}</Button>
      )}
    </form>
  );
}
