import type { RetentionRule } from './data-retention';

/** A sale of an integration that never became an invoice keeps the delivery address this long. */
export const INTEGRATION_ADDRESS_KEEP_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Erases only the address of sales still pending or blocked and untouched for 90 days: the one the
 * platform sent and the one typed to complete the product invoice. The sale itself stays.
 */
export function integrationAddressRetentionRule(
  schema: string,
  now = new Date(),
): RetentionRule {
  return {
    table: `${schema}.integration_operations`,
    rule: `delivery address of unfinished sales idle for ${INTEGRATION_ADDRESS_KEEP_DAYS} days`,
    where: `invoice_id IS NULL AND fiscal_status IN ('none','blocked','needs_attention') AND updated_at < $1
      AND (snapshot -> 'deliveryAddress' IS NOT NULL OR snapshot #> '{productOverride,address}' IS NOT NULL)`,
    params: [new Date(now.getTime() - INTEGRATION_ADDRESS_KEEP_DAYS * DAY_MS)],
    erase: `snapshot = (snapshot - 'deliveryAddress') #- '{productOverride,address}'`,
  };
}
