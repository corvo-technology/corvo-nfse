"use client";

import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { NameForm } from "@/components/profile/name-form";
import { WeeklySummaryToggle } from "@/components/profile/weekly-summary-toggle";
import { ReferralSettingsTermsLink } from "@/components/referrals/settings-terms-link";
import { DeletionSection } from "@/components/settings/deletion-section";

export default function SettingsPage() {
  const t = useTranslations("Settings.general");
  const tp = useTranslations("Profile");
  const { profile, tenantId } = useAuth();
  const billingEnabled = useBillingEnabled();

  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <section aria-labelledby="profile-title" className="dash-in flex flex-col gap-4 rounded-[12px] border border-border p-5">
        <h2 id="profile-title" className="text-[14px] font-medium text-text">{t("dataTitle")}</h2>
        <dl className="text-[13px]">
          <dt className="text-text-3">{t("email")}</dt>
          <dd className="break-all text-[14px] text-text">{profile?.email ?? ""}</dd>
        </dl>
        <NameForm key={profile?.name ?? ""} initial={profile?.name ?? ""} submitLabel={tp("save")} />
      </section>

      {billingEnabled && (
        <section aria-labelledby="weekly-title" className="dash-in flex flex-col gap-4 rounded-[12px] border border-border p-5">
          <h2 id="weekly-title" className="text-[14px] font-medium text-text">{t("weeklyTitle")}</h2>
          <WeeklySummaryToggle key={String(profile?.weeklySummary)} initial={profile?.weeklySummary !== false} />
        </section>
      )}

      <DeletionSection key={`deletion-${tenantId}`} target="account" />

      <ReferralSettingsTermsLink />
    </div>
  );
}
