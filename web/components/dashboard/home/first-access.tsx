"use client";

import { useSharedPlan } from "@/lib/shared-plan";
import Link from "next/link";
import { Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { maskCnpj } from "@/lib/masks";
import type { GettingStarted, GettingStartedStep } from "@/lib/use-getting-started";
import { cn } from "@/lib/utils";

const A1_GUIDE = "/pt/blog/certificado-digital-a1-o-que-e-quando-precisa";

/** Takes the place of the home screen until the account issues its first note. */
export function FirstAccess({ state, children }: { state: Extract<GettingStarted, { status: "ready" }>; children?: React.ReactNode }) {
  const t = useTranslations("FirstAccess");
  const shared = useSharedPlan();
  const locale = useLocale();
  const { fiscalEnvironment } = useAuth();
  const billing = useBillingEnabled();
  const test = fiscalEnvironment === "test";
  const current = state.steps.find((step) => !step.done)?.key;

  const copy = (step: GettingStartedStep): { title: string; text: string | null; action: string } => {
    switch (step.key) {
      case "company":
        return step.done && state.company
          ? { title: t("company.doneTitle"), text: `${state.company.legalName} · ${maskCnpj(state.company.taxId)}`, action: t("company.action") }
          : { title: t("company.title"), text: t("company.text"), action: t("company.action") };
      case "certificate":
        return { title: t("certificate.title"), text: step.done ? null : t("certificate.text"), action: t("certificate.action") };
      case "dps":
        return { title: t("dps.title"), text: step.done ? null : t(test ? "dps.textTest" : "dps.textLive"), action: t("dps.action") };
      case "invoice":
        return test
          ? { title: t("invoice.testTitle"), text: t(billing ? "invoice.testText" : "invoice.testTextNoBilling"), action: t("invoice.testAction") }
          : { title: t("invoice.liveTitle"), text: t(billing && !shared ? "invoice.liveText" : "invoice.liveTextNoBilling"), action: t("invoice.liveAction") };
    }
  };

  return (
    <div data-testid="first-access" className="dash-in flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em] text-balance text-text sm:text-[32px]">{t("title")}</h1>
        <p className="mt-2 text-[15px] text-pretty text-text-2">{t("subtitle", { done: state.done })}</p>
      </div>
      {children}
      <ol className="divide-y divide-border overflow-hidden rounded-[12px] border border-border bg-[#101010]">
        {state.steps.map((step, index) => {
          const active = step.key === current;
          const { title, text, action } = copy(step);
          return (
            <li key={step.key} data-step={step.key} aria-current={active ? "step" : undefined} className="flex gap-4 px-4 py-5 sm:px-6">
              <span
                aria-hidden
                className={cn(
                  "flex h-8 w-8 flex-none items-center justify-center rounded-full text-[14px] font-semibold tabular-nums",
                  step.done ? "bg-[#1d3a30] text-accent" : active ? "bg-accent text-bg" : "border border-border-strong text-text-2"
                )}
              >
                {step.done ? <Check size={16} strokeWidth={2.5} /> : index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className={cn("break-words font-medium", active ? "text-[19px] leading-7 text-text" : "text-[15px] leading-8", step.done ? "text-text-3" : !active && "text-text")}>
                  {title}
                  {step.done && <span className="sr-only"> ({t("done")})</span>}
                </h2>
                {text && <p className={cn("mt-0.5 break-words text-[14px] text-pretty", step.done ? "text-text-3" : "text-text-2")}>{text}</p>}
                {active && step.href && (
                  <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1">
                    <Link href={step.href} className="btn btn-accent min-h-12 px-5 text-[15px] max-sm:w-full">{action}</Link>
                    {step.key === "dps" && (
                      <button type="button" onClick={state.skipDps} className="min-h-11 cursor-pointer text-[14px] text-text-2 underline underline-offset-4 hover:text-text">{t("dps.skip")}</button>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!state.steps.find((step) => step.key === "certificate")?.done && (
        <p className="flex flex-wrap items-center gap-x-2 text-[14px] text-text-3">
          {t("noCertificate")}
          {/* The guide exists in Portuguese only. A new tab keeps the steps where they are. */}
          <a href={A1_GUIDE} target="_blank" rel="noreferrer" hrefLang={locale === "pt" ? undefined : "pt"} className="inline-flex min-h-11 items-center text-text underline underline-offset-4 hover:text-accent">{t("howToGet")}</a>
        </p>
      )}
    </div>
  );
}
