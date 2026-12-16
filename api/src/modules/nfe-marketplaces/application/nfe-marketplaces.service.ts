import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { isValidCnpj, normalizeCnpj } from '@/shared/fiscal/cnpj';
import { INfeMarketplaceRepository } from '../domain/nfe-marketplace';
import type {
  NewNfeMarketplace,
  NfeMarketplace,
} from '../domain/nfe-marketplace';

export const MAX_MARKETPLACES_PER_COMPANY = 30;

@Injectable()
export class NfeMarketplacesService {
  constructor(private readonly marketplaces: INfeMarketplaceRepository) {}

  list(companyId: string, tenantId: string): Promise<NfeMarketplace[]> {
    return this.marketplaces.list(companyId, tenantId);
  }

  async save(
    companyId: string,
    tenantId: string,
    input: NewNfeMarketplace,
  ): Promise<NfeMarketplace> {
    const cnpj = normalizeCnpj(input.cnpj);
    if (!isValidCnpj(cnpj))
      throw new UnprocessableEntityException({
        code: 'MARKETPLACE_CNPJ_INVALID',
        message: 'The CNPJ of the marketplace is not valid',
      });
    // The limit is a read followed by the insert, as in the service favorites: two saves at the same
    // time can go a little past 30. The limit only keeps the list short, so that is accepted.
    const existing = await this.marketplaces.list(companyId, tenantId);
    const isNew = !existing.some((m) => m.cnpj === cnpj);
    if (isNew && existing.length >= MAX_MARKETPLACES_PER_COMPANY)
      throw new ConflictException({
        code: 'MARKETPLACES_LIMIT',
        message: `A company can have up to ${MAX_MARKETPLACES_PER_COMPANY} marketplaces`,
      });
    return this.marketplaces.save(companyId, tenantId, {
      name: input.name.trim(),
      cnpj,
      storeId: input.storeId.trim(),
    });
  }

  async delete(id: string, companyId: string, tenantId: string): Promise<void> {
    if (!(await this.marketplaces.delete(id, companyId, tenantId)))
      throw new NotFoundException({
        code: 'MARKETPLACE_NOT_FOUND',
        message: 'Marketplace not found',
      });
  }
}
