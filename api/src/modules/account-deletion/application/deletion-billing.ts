import { HttpException, Injectable } from '@nestjs/common';
import {
  runWithTenant,
  runWithoutDatabaseScope,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { BillingService } from '@/modules/billing/application/billing.service';
import { WooviPaymentsService } from '@/modules/billing/application/woovi-payments.service';

/** Stops the charges of a workspace at both providers. Both calls are safe to repeat. */
@Injectable()
export class DeletionBilling {
  constructor(
    private readonly stripe: BillingService,
    private readonly woovi: WooviPaymentsService,
  ) {}

  /** On request: no further charge; what was already paid is not cut short. */
  stopRenewal(tenantId: string): Promise<void> {
    return this.scoped(tenantId, async () => {
      await this.stripe.stopRenewal(tenantId);
      await this.cancelPix(tenantId);
    });
  }

  /** Before erasing: nothing may be left that could charge a workspace that no longer exists. */
  end(tenantId: string): Promise<void> {
    return this.scoped(tenantId, async () => {
      await this.stripe.endSubscriptions(tenantId);
      await this.cancelPix(tenantId);
    });
  }

  private scoped(tenantId: string, work: () => Promise<void>): Promise<void> {
    return runWithoutDatabaseScope(() => runWithTenant(tenantId, work));
  }

  private async cancelPix(tenantId: string): Promise<void> {
    try {
      await this.woovi.cancelPixSubscription(tenantId);
    } catch (error) {
      // No Pix Automático contract: nothing to cancel.
      const code =
        error instanceof HttpException
          ? (error.getResponse() as { code?: string }).code
          : undefined;
      if (code !== 'PIX_SUBSCRIPTION_NOT_FOUND') throw error;
    }
  }
}
