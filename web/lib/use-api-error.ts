"use client";

import { useTranslations } from "next-intl";
import { apiErrorMessage, invoiceErrorText } from "@/lib/api-errors";
import { useSharedPlan } from "@/lib/shared-plan";

/** Texts that ask to buy or change plan: a workspace on another one's plan reads a neutral one instead. */
const SHARED_TEXT: Record<string, string> = {
  insufficient_credits: "shared_no_notes",
  quota_exceeded: "shared_no_notes",
  monthly_limit_exceeded: "shared_no_notes",
  plan_blocked: "shared_no_notes",
};

function useErrorCatalog() {
  const te = useTranslations("ApiErrors");
  const shared = useSharedPlan();
  const key = (code: string) => (shared ? (SHARED_TEXT[code] ?? code) : code);
  return { has: (code: string) => te.has(key(code)), text: (code: string) => te(key(code)) };
}

/** The reason of a rejected invoice: `(code, message) => text`. */
export function useInvoiceErrorText(): (code: string | null | undefined, message: string | null | undefined) => string {
  const { has, text } = useErrorCatalog();
  return (code, message) => invoiceErrorText(code, message, has, text);
}

/** `(error, fallback) => text in the user's language`: the translation of the API's code, else `fallback`. */
export function useApiErrorText(): (error: unknown, fallback: string) => string {
  const { has, text } = useErrorCatalog();
  return (error, fallback) => apiErrorMessage(error, has, text, fallback);
}

