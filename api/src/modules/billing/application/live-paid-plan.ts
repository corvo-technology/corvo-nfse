import { PAID_PLAN_SLUGS } from '@/modules/plans/application/pricing.service';
import { hasPaidAccess } from '../domain/billing-policy';

/** A paid plan that still covers `now`, grace included. Retired plans and no plan do not count. */
export function hasLivePaidPlan(
  planSlug: string,
  status: string | null,
  paidUntil: Date | null,
  now = new Date(),
): boolean {
  return (
    (PAID_PLAN_SLUGS as string[]).includes(planSlug) &&
    hasPaidAccess(status, paidUntil, now)
  );
}
