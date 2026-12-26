import { DateTime } from 'luxon';

/**
 * The Sefin clock runs a few seconds behind ours, so a dhEmi taken from our
 * clock can look later than its processing time (E0008). Back it off a little.
 */
export const DPS_ISSUED_AT_MARGIN_MS = 60_000;

/**
 * dhEmi of the DPS. A scheduled invoice is created before its competence day,
 * and the Sefin rejects a competence later than dhEmi (E0015), so it uses the
 * fixed release instant instead of the creation time. The safety margin never
 * moves dhEmi before 00:00 (São Paulo) of that instant's day, or the competence
 * of a note created just after midnight would end up later than dhEmi (E0015).
 */
export function dpsIssuedAt(snapshot: {
  createdAt: Date;
  scheduledFor?: Date | null;
}): Date {
  const base = snapshot.scheduledFor ?? snapshot.createdAt;
  const startOfDay = DateTime.fromJSDate(base, { zone: 'America/Sao_Paulo' })
    .startOf('day')
    .toMillis();
  return new Date(
    Math.max(base.getTime() - DPS_ISSUED_AT_MARGIN_MS, startOfDay),
  );
}
