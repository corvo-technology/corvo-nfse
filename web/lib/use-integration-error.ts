"use client";

import { useTranslations } from "next-intl";
import { explainError } from "@/lib/integrations";
import { useSharedPlan } from "@/lib/shared-plan";

/** `(raw) => plain text`: a reason code, a known technical message or, last, the raw text under a generic sentence. */
export function useIntegrationErrorText(): (raw: string | null | undefined) => string {
  const t = useTranslations("Integrations");
  return (raw) => {
    const found = explainError(raw);
    if (!found) return "";
    if (found.kind === "reason") return t(`reasons.${found.code}.title`);
    if (found.kind === "known") return t(`errors.${found.key}`);
    return `${t("errors.unknown")} ${found.raw}`;
  };
}

/** What to do about a reason code, or an empty text when the code is not one we know. */
export function useReasonAction(): (code: string | null | undefined) => string {
  const t = useTranslations("Integrations");
  const shared = useSharedPlan();
  return (code) => {
    const found = explainError(code);
    if (found?.kind !== "reason") return "";
    // On another workspace's plan there is nothing to buy or change here.
    return shared && found.code === "quota_exceeded" ? t("sharedQuotaAction") : t(`reasons.${found.code}.action`);
  };
}
