/**
 * Platforms shown on the public integrations page, by group. The facts on each card (events,
 * cancellations, how the webhook is checked) live in messages/*.json under IntegrationsPage.platforms
 * and come from the connectors in api/src/modules/integrations/connectors.
 */
export const INTEGRATION_GROUPS = ["pay", "info"] as const;
export type IntegrationGroup = (typeof INTEGRATION_GROUPS)[number];

export type IntegrationStatus = "live" | "soon";

export interface IntegrationPlatform {
  id: string;
  name: string;
  /** One or two letters on the card badge. */
  initial: string;
  group: IntegrationGroup;
  /** "live": the connector is on main and has its own page. "soon": the connector is still in an open PR. */
  status: IntegrationStatus;
}

export const INTEGRATION_PLATFORMS: readonly IntegrationPlatform[] = [
  { id: "mercadopago", name: "Mercado Pago", initial: "MP", group: "pay", status: "live" },
  { id: "stripe", name: "Stripe", initial: "S", group: "pay", status: "live" },
  { id: "asaas", name: "Asaas", initial: "A", group: "pay", status: "soon" },
  { id: "pagarme", name: "Pagar.me", initial: "P", group: "pay", status: "soon" },
  { id: "woovi", name: "Woovi", initial: "W", group: "pay", status: "live" },
  { id: "abacatepay", name: "AbacatePay", initial: "Ab", group: "pay", status: "live" },
  { id: "pushinpay", name: "PushinPay", initial: "Pu", group: "pay", status: "live" },
  { id: "hotmart", name: "Hotmart", initial: "H", group: "info", status: "live" },
  { id: "kiwify", name: "Kiwify", initial: "K", group: "info", status: "live" },
  { id: "eduzz", name: "Eduzz", initial: "E", group: "info", status: "soon" },
  { id: "monetizze", name: "Monetizze", initial: "Mo", group: "info", status: "soon" },
];

/** Platforms whose connector exists today: each has its own page at /integrations/[id]. */
export const LIVE_INTEGRATIONS = INTEGRATION_PLATFORMS.filter((platform) => platform.status === "live");

export function liveIntegration(id: string): IntegrationPlatform | undefined {
  return LIVE_INTEGRATIONS.find((platform) => platform.id === id);
}
