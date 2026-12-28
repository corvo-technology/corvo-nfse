import { ApplicationError } from '@/shared/errors/application-error';
import { NO_NOTE_LIMIT, usageSummary } from './billing-policy';

export const SERVICE_LIMIT_MESSAGE =
  'No service invoices (NFS-e) left: the plan quota of the period is used up and there are no single notes';
export const PRODUCT_LIMIT_MESSAGE =
  'No NF-e/NFC-e left: the plan quota of the period is used up and there is no pack or single note';

export class BillingRuleError extends ApplicationError {
  constructor(
    code: string,
    message: string,
    kind: 'validation' | 'conflict' | 'not_found' = 'validation',
  ) {
    super({ code, kind, safeMessage: message });
  }
}

export interface BillingPeriodState {
  id: string;
  tenantId: string;
  planSlug: string;
  periodStart: Date;
  periodEnd: Date;
  included: number;
  authorized: number;
  reserved: number;
  /** Product notes (NF-e and NFC-e) of the period. */
  productIncluded: number | null;
  unlimited: boolean | null;
  customerId: string | null;
  subscriptionId: string | null;
}

/** A monthly franchise and its billable, authorized consumption. No provider or persistence dependencies. */
export class BillingPeriod {
  constructor(readonly state: BillingPeriodState) {}
  get summary() {
    if (this.state.unlimited)
      return { included_remaining: NO_NOTE_LIMIT, hard_limit: NO_NOTE_LIMIT };
    return usageSummary(
      this.state.included,
      this.state.authorized,
      this.state.reserved,
    );
  }
  reserve(
    blocked: boolean,
    dailyLimit: number | null,
    dailyUsed: number,
  ): void {
    if (blocked)
      throw new BillingRuleError(
        'plan_blocked',
        'Paid subscription required or payment grace expired',
      );
    if (
      !this.state.unlimited &&
      this.state.authorized + this.state.reserved >= this.state.included
    ) {
      throw new BillingRuleError(
        'monthly_limit_exceeded',
        SERVICE_LIMIT_MESSAGE,
      );
    }
    if (dailyLimit !== null && dailyUsed >= dailyLimit)
      throw new BillingRuleError(
        'daily_limit_exceeded',
        'Daily processing limit reached',
      );
    this.state.reserved += 1;
  }
  settle(authorized: boolean): void {
    if (this.state.reserved < 1)
      throw new BillingRuleError(
        'invalid_usage_reservation',
        'No reserved processing to settle',
        'conflict',
      );
    this.state.reserved -= 1;
    if (authorized) this.state.authorized += 1;
  }
}
