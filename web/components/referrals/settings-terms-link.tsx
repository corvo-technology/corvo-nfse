"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useDeploymentConfig } from "@/lib/deployment-config-context";
import { referrals } from "@/lib/referrals";

/** With the program off the menu item can be gone: whoever took part still finds the terms here. */
export function ReferralSettingsTermsLink() {
  const t = useTranslations("Referrals");
  const cloud = useDeploymentConfig().deploymentMode === "cloud";
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!cloud) return;
    const controller = new AbortController();
    referrals.summary(controller.signal).then(
      (summary) => setShow(summary.participant && !summary.rules.enabled),
      () => {},
    );
    return () => controller.abort();
  }, [cloud]);

  if (!show) return null;
  return (
    <p className="text-[13px]">
      <Link href="/app/referrals/terms" className="text-accent underline underline-offset-2">{t("termsLink")}</Link>
    </p>
  );
}
