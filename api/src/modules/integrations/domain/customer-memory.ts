import type { IntegrationEnvironment, NormalizedOperation } from './connector';

/** A stable reference of the platform that always points to the same customer (a subscription, a customer id). */
export interface CustomerRef {
  kind: string;
  value: string;
}

export interface CustomerMemoryScope {
  tenantId: string;
  connectionId: string;
  environment: IntegrationEnvironment;
}

/** The customer a reference was last confirmed for. */
export interface RememberedCustomer {
  taxId: string;
  /** The e-mail of the sale that confirmed it, lowercase; null when that sale had none. */
  email: string | null;
  confirmedAt: Date;
}

/** E-mails are compared without case and surrounding spaces. */
export function normalizeEmail(
  email: string | null | undefined,
): string | null {
  const value = email?.trim().toLowerCase();
  return value ? value : null;
}

/** The references of a sale that its connector declared as identifying the customer. */
export function customerRefsOf(
  refs: NormalizedOperation['externalRefs'],
  kinds: readonly string[] | undefined,
): CustomerRef[] {
  if (!kinds) return [];
  return kinds.flatMap((kind) => {
    const value = refs[kind];
    return typeof value === 'string' && value.trim()
      ? [{ kind, value: value.trim() }]
      : [];
  });
}
