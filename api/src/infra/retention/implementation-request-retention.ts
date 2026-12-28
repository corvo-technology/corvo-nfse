import type { RetentionRule } from './data-retention';

export const IMPLEMENTATION_REQUEST_KEEP_MONTHS = 12;

/**
 * Requests of the on-premises setup page are personal data of a sales contact: deleted 12 months after
 * the last status change (a new one counts from its arrival). The ones that became a deal (`won`) stay.
 * `schema` is already escaped for SQL.
 */
export function implementationRequestRetentionRule(
  schema: string,
  now = new Date(),
): RetentionRule {
  const before = new Date(now);
  before.setUTCMonth(before.getUTCMonth() - IMPLEMENTATION_REQUEST_KEEP_MONTHS);
  return {
    table: `${schema}.implementation_requests`,
    rule: `not won, status unchanged for ${IMPLEMENTATION_REQUEST_KEEP_MONTHS} months: delete`,
    where: `status <> 'won' AND status_changed_at < $1`,
    params: [before],
  };
}
