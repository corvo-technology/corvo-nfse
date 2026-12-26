import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { INfeMarketplaceRepository } from '../domain/nfe-marketplace';
import type {
  NewNfeMarketplace,
  NfeMarketplace,
} from '../domain/nfe-marketplace';
import { NfeMarketplaceOrmEntity } from './nfe-marketplace.orm-entity';

interface Row {
  id: string;
  company_id: string;
  name: string;
  cnpj: string;
  store_id: string;
  created_at: Date;
}

@Injectable()
export class TypeOrmNfeMarketplaceRepository implements INfeMarketplaceRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Schema-qualified: production connections have no search_path. */
  private table(): string {
    return this.dataSource.getMetadata(NfeMarketplaceOrmEntity).tablePath;
  }

  list(companyId: string, tenantId: string): Promise<NfeMarketplace[]> {
    return runWithTenant(tenantId, async () => {
      const rows = await this.dataSource.manager.query<Row[]>(
        `SELECT * FROM ${this.table()} WHERE company_id = $1 AND tenant_id = $2 ORDER BY lower(name), id`,
        [companyId, tenantId],
      );
      return rows.map(toDomain);
    });
  }

  save(
    companyId: string,
    tenantId: string,
    input: NewNfeMarketplace,
  ): Promise<NfeMarketplace> {
    return runWithTenant(tenantId, async () => {
      const rows = await this.dataSource.manager.query<Row[]>(
        `INSERT INTO ${this.table()} (tenant_id, company_id, name, cnpj, store_id) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (company_id, cnpj) DO UPDATE SET name = EXCLUDED.name, store_id = EXCLUDED.store_id
         RETURNING *`,
        [tenantId, companyId, input.name, input.cnpj, input.storeId],
      );
      return toDomain(rows[0]);
    });
  }

  delete(id: string, companyId: string, tenantId: string): Promise<boolean> {
    return runWithTenant(tenantId, async () => {
      const rows = await this.dataSource.manager.query<Array<{ id: string }>>(
        `DELETE FROM ${this.table()} WHERE id = $1 AND company_id = $2 AND tenant_id = $3 RETURNING id`,
        [id, companyId, tenantId],
      );
      // DELETE ... RETURNING resolves to [rows, affected] in the pg driver.
      const list = (Array.isArray(rows[0]) ? rows[0] : rows) as unknown[];
      return list.length > 0;
    });
  }
}

function toDomain(row: Row): NfeMarketplace {
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    cnpj: row.cnpj,
    storeId: row.store_id,
    createdAt: row.created_at,
  };
}
