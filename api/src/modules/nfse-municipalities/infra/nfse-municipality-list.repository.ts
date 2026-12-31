import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runWithoutDatabaseScope } from '@/infra/persistence/typeorm/tenant-context.storage';
import { schemaQualifier } from '@/modules/platform-admin/infra/read/schema-qualifier';
import type { MunicipalityRow } from '../domain/municipality-list';

export interface StoredMunicipalityList {
  rows: MunicipalityRow[];
  /** Day the panel said it was updated (YYYY-MM-DD). */
  panelDate: string;
}

/**
 * The last good list, one row in the platform table `nfse_municipality_list` (public data: no
 * tenant, no RLS).
 */
@Injectable()
export class NfseMunicipalityListRepository {
  private readonly table: string;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    this.table = schemaQualifier(dataSource)('nfse_municipality_list');
  }

  private query<R>(sql: string, params: readonly unknown[]): Promise<R[]> {
    return runWithoutDatabaseScope(() =>
      this.dataSource.query<R[]>(sql, [...params]),
    );
  }

  async get(): Promise<StoredMunicipalityList | null> {
    const [row] = await this.query<StoredMunicipalityList>(
      `SELECT rows, to_char(panel_date, 'YYYY-MM-DD') AS "panelDate"
         FROM ${this.table} WHERE rows IS NOT NULL`,
      [],
    );
    return row ?? null;
  }

  /** One statement, so readers see the old list or the new one. Never goes back to an older date. */
  async save(list: StoredMunicipalityList, now: Date): Promise<void> {
    await this.query(
      `INSERT INTO ${this.table} AS current (id, rows, panel_date, refreshed_at)
       VALUES (1, $1::jsonb, $2, $3)
       ON CONFLICT (id) DO UPDATE SET
         rows = EXCLUDED.rows, panel_date = EXCLUDED.panel_date, refreshed_at = EXCLUDED.refreshed_at
       WHERE current.panel_date IS NULL OR current.panel_date <= EXCLUDED.panel_date`,
      [JSON.stringify(list.rows), list.panelDate, now],
    );
  }
}
