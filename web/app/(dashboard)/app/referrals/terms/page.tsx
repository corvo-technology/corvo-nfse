"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ReferralTermsContent } from "@/components/referrals/terms-content";
import { DataTableSkeleton } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { referrals } from "@/lib/referrals";
import type { ReferralRules } from "@/lib/referral-rules";

/** The terms inside the dashboard: readable even with the program off. */
export default function ReferralTermsPage() {
  const t = useTranslations("Referrals");
  const [rules, setRules] = useState<ReferralRules | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    referrals.summary(controller.signal).then(
      (summary) => setRules(summary.rules),
      () => { if (!controller.signal.aborted) setFailed(true); },
    );
    return () => controller.abort();
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6">
      <Link href="/app/referrals" className="text-[13px] text-accent underline underline-offset-2">{t("back")}</Link>
      {rules ? <ReferralTermsContent rules={rules} /> : failed ? <EmptyState tone="danger" title={t("loadFailed")} /> : <DataTableSkeleton label={t("title")} />}
    </div>
  );
}
