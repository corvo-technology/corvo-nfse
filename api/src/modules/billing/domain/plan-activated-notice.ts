import type { AccountNotice } from '@/shared/events/account-notice.events';

type PlanActivated = Extract<AccountNotice, { kind: 'plan-activated' }>;

/** What the "plano ativo" e-mail says, taken from the plan row so it never drifts from the catalog. */
export function planActivatedNotice(
  plan: {
    slug: string;
    name: string;
    monthlyCreditAllowance: number;
    productNoteAllowance: number;
    unlimitedNotes: boolean;
    maxActiveCompanies: number;
    creditUnitPriceCents: number;
  },
  sale: {
    cycle: PlanActivated['cycle'];
    amountCents: number | null;
    renewsAt: Date;
    method: PlanActivated['method'];
  },
): PlanActivated {
  return {
    kind: 'plan-activated',
    planSlug: plan.slug,
    planName: plan.name,
    monthlyAllowance: plan.monthlyCreditAllowance,
    productNoteAllowance: plan.unlimitedNotes
      ? null
      : plan.productNoteAllowance,
    maxActiveCompanies:
      plan.maxActiveCompanies >= 999999 ? null : plan.maxActiveCompanies,
    extraNoteCents: plan.creditUnitPriceCents,
    ...sale,
  };
}
