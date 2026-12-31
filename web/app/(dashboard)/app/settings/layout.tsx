import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { PageHeader } from "@/components/ui/page-header";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const t = useTranslations("Settings");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} />
      <SettingsTabs />
      {children}
    </div>
  );
}
