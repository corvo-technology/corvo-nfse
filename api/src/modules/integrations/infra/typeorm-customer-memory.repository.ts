import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import type {
  CustomerMemoryScope,
  CustomerRef,
  RememberedCustomer,
} from '../domain/customer-memory';
import { normalizeEmail } from '../domain/customer-memory';
import { ICustomerMemoryRepository } from '../domain/customer-memory.repository';
import { IntegrationCustomerLinkOrmEntity } from './integration-customer-link.orm-entity';

@Injectable()
export class TypeOrmCustomerMemoryRepository extends ICustomerMemoryRepository {
  constructor(
    @InjectRepository(IntegrationCustomerLinkOrmEntity)
    private readonly repo: Repository<IntegrationCustomerLinkOrmEntity>,
  ) {
    super();
  }

  find(
    scope: CustomerMemoryScope,
    refs: CustomerRef[],
  ): Promise<RememberedCustomer[]> {
    if (refs.length === 0) return Promise.resolve([]);
    return runWithTenant(scope.tenantId, async () => {
      const rows = await this.repo
        .createQueryBuilder('l')
        .where(
          'l.tenantId = :tenantId AND l.connectionId = :connectionId AND l.environment = :environment',
          scope,
        )
        .andWhere(
          `(${refs
            .map(
              (_ref, i) =>
                `(l.refKind = :kind${i} AND l.refValue = :value${i})`,
            )
            .join(' OR ')})`,
          Object.fromEntries(
            refs.flatMap((ref, i) => [
              [`kind${i}`, ref.kind],
              [`value${i}`, ref.value],
            ]),
          ),
        )
        .getMany();
      return rows.map((row) => ({
        taxId: row.taxId,
        email: row.email,
        confirmedAt: row.confirmedAt,
      }));
    });
  }

  remember(
    scope: CustomerMemoryScope,
    refs: CustomerRef[],
    customer: { taxId: string; email: string | null },
  ): Promise<CustomerRef[]> {
    if (refs.length === 0) return Promise.resolve([]);
    return runWithTenant(scope.tenantId, async () => {
      const { driver } = this.repo.manager.connection;
      const table = this.repo.metadata.tablePath
        .split('.')
        .map((part) => driver.escape(part))
        .join('.');
      const changed: CustomerRef[] = [];
      for (const ref of refs) {
        // A confirmation of the same document is reported as unchanged, so waiting sales
        // are not re-examined for nothing.
        const rows: Array<{ previous_tax_id: string | null }> =
          await this.repo.query(
            `WITH old AS (
               SELECT tax_id FROM ${table}
               WHERE tenant_id = $1 AND connection_id = $2 AND environment = $3 AND ref_kind = $4 AND ref_value = $5
             ), up AS (
               INSERT INTO ${table} AS l (tenant_id, connection_id, environment, ref_kind, ref_value, tax_id, email, confirmed_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, now())
               ON CONFLICT (tenant_id, connection_id, environment, ref_kind, ref_value) DO UPDATE SET
                 tax_id = EXCLUDED.tax_id, email = EXCLUDED.email, confirmed_at = now()
               RETURNING 1
             )
             SELECT (SELECT tax_id FROM old) AS previous_tax_id FROM up`,
            [
              scope.tenantId,
              scope.connectionId,
              scope.environment,
              ref.kind,
              ref.value,
              customer.taxId,
              normalizeEmail(customer.email),
            ],
          );
        if (rows[0]?.previous_tax_id !== customer.taxId) changed.push(ref);
      }
      return changed;
    });
  }
}
