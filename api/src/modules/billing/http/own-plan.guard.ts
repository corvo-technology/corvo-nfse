import { CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import { BillingRepository } from '../domain/billing.repository';
import { sharedPlanRefusal } from '../domain/shared-plan-refusal';

/** For routes about buying or seeing a plan: a shared workspace is refused. */
@Injectable()
export class OwnPlanGuard implements CanActivate {
  constructor(private readonly repository: BillingRepository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithAuthContext>();
    const tenantId = request.authContext?.activeTenantId;
    if (tenantId && (await this.repository.payerOf(tenantId)))
      throw sharedPlanRefusal();
    return true;
  }
}
