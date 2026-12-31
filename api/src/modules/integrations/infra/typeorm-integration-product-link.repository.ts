import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  IIntegrationProductLinkRepository,
  type ProductLink,
} from '../domain/product-link';
import { IntegrationProductLinkOrmEntity } from './integration-product-link.orm-entity';

@Injectable()
export class TypeOrmIntegrationProductLinkRepository extends IIntegrationProductLinkRepository {
  constructor(
    @InjectRepository(IntegrationProductLinkOrmEntity)
    private readonly repo: Repository<IntegrationProductLinkOrmEntity>,
  ) {
    super();
  }

  list(connectionId: string, tenantId: string): Promise<ProductLink[]> {
    return runWithTenant(tenantId, async () =>
      (await this.repo.find({ where: { connectionId, tenantId } })).map(
        ({ productKey, productId }) => ({ productKey, productId }),
      ),
    );
  }

  save(
    connectionId: string,
    tenantId: string,
    link: ProductLink,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      await this.repo.upsert(
        { connectionId, tenantId, ...link, updatedAt: new Date() },
        ['tenantId', 'connectionId', 'productKey'],
      );
    });
  }

  remove(
    connectionId: string,
    tenantId: string,
    productKey: string,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      await this.repo.delete({ connectionId, tenantId, productKey });
    });
  }
}
