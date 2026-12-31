import type { BillingUsage, NoteQuota } from "./types";

export interface QuotaLine {
  used: number;
  total: number;
  left: number;
}

/** The notes of the period, ready for the screen. An answer without the fields by type is read as service notes only. */
export interface Quotas {
  unlimited: boolean;
  services: QuotaLine;
  /** null when the API does not tell it. */
  products: QuotaLine | null;
  /** NF-e/NFC-e left in packs already paid with avulsas. */
  pack: number;
  emitted: number;
}

export const quotaLine = (quota: NoteQuota): QuotaLine => {
  const used = quota.used + quota.reserved;
  return { used, total: quota.included ?? 0, left: quota.remaining ?? 0 };
};

export function quotasOf(usage: BillingUsage): Quotas {
  const legacy = { used: usage.creditsUsed, total: usage.monthlyAllowance, left: usage.creditsRemaining };
  return {
    unlimited: usage.unlimited === true,
    services: usage.services ? quotaLine(usage.services) : legacy,
    products: usage.products ? quotaLine(usage.products) : null,
    pack: usage.packRemaining ?? 0,
    emitted: usage.emitted ?? legacy.used,
  };
}

/** The plan gives notes of some type in this period. */
export const hasQuota = (quotas: Quotas): boolean => quotas.unlimited || quotas.services.total > 0 || (quotas.products?.total ?? 0) > 0;
