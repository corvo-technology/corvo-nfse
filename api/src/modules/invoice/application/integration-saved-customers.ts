import { Injectable } from '@nestjs/common';
import {
  SavedCustomerPort,
  type KnownRecipient,
} from '@/modules/integrations/domain/saved-customer.port';
import { CustomerDirectory } from '../domain/customer-directory';

/** Answers the integrations module from the workspace's saved customers. */
@Injectable()
export class IntegrationSavedCustomers extends SavedCustomerPort {
  constructor(private readonly directory: CustomerDirectory) {
    super();
  }

  async find(
    tenantId: string,
    environment: 'test' | 'live',
    taxId: string,
  ): Promise<{ name: string; email: string | null } | null> {
    const saved = await this.directory.find({ tenantId, environment }, taxId);
    return saved ? { name: saved.name, email: saved.email } : null;
  }

  async findRecipient(
    tenantId: string,
    environment: 'test' | 'live',
    taxId: string,
  ): Promise<KnownRecipient | null> {
    const saved = await this.directory.find({ tenantId, environment }, taxId);
    return saved
      ? {
          name: saved.name,
          email: saved.email,
          indIeDest: saved.indIeDest,
          stateRegistration: saved.stateRegistration,
        }
      : null;
  }

  async findByEmail(
    tenantId: string,
    environment: 'test' | 'live',
    email: string,
  ): Promise<
    Array<{ name: string; email: string | null; taxId: string | null }>
  > {
    const found = await this.directory.findByEmail(
      { tenantId, environment },
      email,
      2,
    );
    return found.map((customer) => ({
      name: customer.name,
      email: customer.email,
      taxId: customer.taxId,
    }));
  }
}
