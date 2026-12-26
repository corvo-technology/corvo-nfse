"use client";

import { createContext, useContext } from "react";
import type { AvailableTenant, SessionPayload } from "./api";

const SharedPlanContext = createContext(false);

/**
 * True inside a workspace that uses the plan of another one: nothing there shows a price, a
 * purchase, the plan's name or its total. False without a provider and with an older API.
 */
export const useSharedPlan = () => useContext(SharedPlanContext);
export const SharedPlanProvider = SharedPlanContext.Provider;

export const activeTenant = (session: SessionPayload | null | undefined): AvailableTenant | undefined =>
  session?.availableTenants?.find((item) => item.tenantId === session.activeTenantId);

/** Workspaces that use the plan of this one. Only the owner gets `payerTenantId`, so only the owner sees them. */
export const sharersOf = (tenantId: string | null | undefined, tenants: AvailableTenant[]): AvailableTenant[] =>
  tenantId ? tenants.filter((item) => item.sharesPlan === true && item.payerTenantId === tenantId) : [];

/** "5 de janeiro", or null when the date is missing or broken. */
export function periodDate(value: string | null | undefined, locale: string): string | null {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { day: "numeric", month: "long", timeZone: "America/Sao_Paulo" }).format(date);
}
