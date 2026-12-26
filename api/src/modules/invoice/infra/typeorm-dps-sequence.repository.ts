import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { CompanyOrmEntity } from '@/modules/company/infra/company.orm-entity';
import { DpsSequenceOrmEntity } from './dps-sequence.orm-entity';
import { InvoiceOrmEntity } from './invoice.orm-entity';
import { NotFoundException } from '@nestjs/common';
import { requireTenantId } from '@/infra/persistence/typeorm/tenant-scope';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { randomInt } from 'node:crypto';
import {
  DpsSeriesChange,
  IDpsSequenceRepository,
} from '../domain/dps-sequence';

/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */

/**
 * Test notes go to the Receita's Produção Restrita, one shared notebook per CNPJ that every Corvo
 * installation using that CNPJ writes into. Each installation counts on its own, so two of them
 * starting at 1 would repeat numbers (E0014). A test company therefore starts at a random high
 * number: the installations no longer meet. Live companies start at 0, because their numbering
 * continues whatever the company issued before and is set explicitly.
 */
export function initialDpsNumber(
  environment: string,
  random: (min: number, max: number) => number = randomInt,
): number {
  return environment === 'test' ? random(100_000, 900_000_000) : 0;
}

@Injectable()
export class TypeOrmDpsSequenceRepository implements IDpsSequenceRepository {
  private readonly logger = new Logger(TypeOrmDpsSequenceRepository.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async reserveNext(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<{ series: string; number: number }> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const companies = this.dataSource.getMetadata(CompanyOrmEntity).tablePath;
      const sequences =
        this.dataSource.getMetadata(DpsSequenceOrmEntity).tablePath;
      const queryRunner = this.dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction('READ COMMITTED');

      try {
        // Ensure sequence row exists
        await queryRunner.query(
          `INSERT INTO ${sequences} (company_id, series, current_number) SELECT c.id, c.dps_series, $4::bigint FROM ${companies} c WHERE c.id = $1 AND c.tenant_id = $2 AND c.environment = $3 AND c.deleted_at IS NULL ON CONFLICT (company_id) DO NOTHING`,
          [companyId, tenantId, environment, initialDpsNumber(environment)],
        );

        // Increment and return
        const result = await queryRunner.query(
          `UPDATE ${sequences} SET current_number = current_number + 1, updated_at = now() WHERE company_id = $1 AND EXISTS (SELECT 1 FROM ${companies} c WHERE c.id = $1 AND c.tenant_id = $2 AND c.environment = $3 AND c.deleted_at IS NULL) RETURNING series, current_number`,
          [companyId, tenantId, environment],
        );

        if (!result[0].length)
          throw new NotFoundException({
            code: 'RESOURCE_NOT_FOUND',
            message: 'Resource not found',
          });
        await queryRunner.commitTransaction();

        return {
          // TypeORM returns [rows, affectedCount] for PostgreSQL UPDATE.
          series: result[0][0].series,
          number: Number(result[0][0].current_number),
        };
      } catch (e) {
        await queryRunner.rollbackTransaction();
        throw e;
      } finally {
        await queryRunner.release();
      }
    });
  }

  async current(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<{ series: string; lastNumber: number }> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const companies = this.dataSource.getMetadata(CompanyOrmEntity).tablePath;
      const sequences =
        this.dataSource.getMetadata(DpsSequenceOrmEntity).tablePath;
      // Only reads: opening the screen must not create the row, or a test company
      // would lose its random starting number.
      const rows: { series: string; current_number: string }[] =
        await this.dataSource.query(
          `SELECT COALESCE(s.series, c.dps_series) AS series, COALESCE(s.current_number, 0) AS current_number
           FROM ${companies} c LEFT JOIN ${sequences} s ON s.company_id = c.id
           WHERE c.id = $1 AND c.tenant_id = $2 AND c.environment = $3 AND c.deleted_at IS NULL`,
          [companyId, tenantId, environment],
        );
      if (!rows.length)
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Resource not found',
        });
      return {
        series: rows[0].series,
        lastNumber: Number(rows[0].current_number),
      };
    });
  }

  async raiseTo(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    lastNumber: number,
  ): Promise<{ series: string; lastNumber: number }> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const companies = this.dataSource.getMetadata(CompanyOrmEntity).tablePath;
      const sequences =
        this.dataSource.getMetadata(DpsSequenceOrmEntity).tablePath;
      const queryRunner = this.dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction('READ COMMITTED');
      let rows: { series: string; current_number: string }[];
      try {
        rows = await queryRunner.query(
          `INSERT INTO ${sequences} AS s (company_id, series, current_number)
           SELECT c.id, c.dps_series, $4::bigint FROM ${companies} c
           WHERE c.id = $1 AND c.tenant_id = $2 AND c.environment = $3 AND c.deleted_at IS NULL
           ON CONFLICT (company_id) DO UPDATE
             SET current_number = GREATEST(s.current_number, EXCLUDED.current_number),
                 updated_at = now()
           RETURNING series, current_number`,
          [companyId, tenantId, environment, lastNumber],
        );
        await queryRunner.commitTransaction();
      } catch (e) {
        await queryRunner.rollbackTransaction();
        throw e;
      } finally {
        await queryRunner.release();
      }
      if (!rows.length)
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Resource not found',
        });
      return {
        series: rows[0].series,
        lastNumber: Number(rows[0].current_number),
      };
    });
  }

  async numberingCheckedAt(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<Date | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const companies = this.dataSource.getMetadata(CompanyOrmEntity).tablePath;
      const sequences =
        this.dataSource.getMetadata(DpsSequenceOrmEntity).tablePath;
      const rows: { checked_at: Date | null }[] = await this.dataSource.query(
        `SELECT s.numbering_checked_at AS checked_at
         FROM ${companies} c LEFT JOIN ${sequences} s ON s.company_id = c.id
         WHERE c.id = $1 AND c.tenant_id = $2 AND c.environment = $3 AND c.deleted_at IS NULL`,
        [companyId, tenantId, environment],
      );
      if (!rows.length)
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Resource not found',
        });
      return rows[0].checked_at ? new Date(rows[0].checked_at) : null;
    });
  }

  async markNumberingChecked(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<void> {
    await runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const companies = this.dataSource.getMetadata(CompanyOrmEntity).tablePath;
      const sequences =
        this.dataSource.getMetadata(DpsSequenceOrmEntity).tablePath;
      // Creates the row when missing (with the same starting number reserveNext would use).
      const rows: unknown[] = await this.dataSource.query(
        `INSERT INTO ${sequences} AS s (company_id, series, current_number, numbering_checked_at)
         SELECT c.id, c.dps_series, $4::bigint, now() FROM ${companies} c
         WHERE c.id = $1 AND c.tenant_id = $2 AND c.environment = $3 AND c.deleted_at IS NULL
         ON CONFLICT (company_id) DO UPDATE SET numbering_checked_at = now()
         RETURNING company_id`,
        [companyId, tenantId, environment, initialDpsNumber(environment)],
      );
      if (!rows.length)
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Resource not found',
        });
    });
  }

  async changeSeriesIfUnused(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    series: string,
  ): Promise<DpsSeriesChange> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const companies = this.dataSource.getMetadata(CompanyOrmEntity).tablePath;
      const sequences =
        this.dataSource.getMetadata(DpsSequenceOrmEntity).tablePath;
      const invoices = this.dataSource.getMetadata(InvoiceOrmEntity).tablePath;
      const queryRunner = this.dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction('READ COMMITTED');
      try {
        // One statement decides: the series moves only if no invoice of this company and
        // environment already holds a DPS number. Two concurrent changes cannot both win.
        const changed: [unknown[], number] = await queryRunner.query(
          `UPDATE ${companies} c SET dps_series = $4, updated_at = now()
           WHERE c.id = $1 AND c.tenant_id = $2 AND c.environment = $3 AND c.deleted_at IS NULL
             AND c.dps_series IS DISTINCT FROM $4
             AND NOT EXISTS (
               SELECT 1 FROM ${invoices} i
               WHERE i.company_id = c.id AND i.tenant_id = $2 AND i.environment = $3 AND i.dps_number IS NOT NULL)
           RETURNING c.id`,
          [companyId, tenantId, environment, series],
        );
        if (changed[0].length) {
          // The new series starts from scratch, like a company that never issued: the number goes
          // back to the starting value and the numbering is checked with the government again.
          await queryRunner.query(
            `INSERT INTO ${sequences} AS s (company_id, series, current_number)
             VALUES ($1, $2, $3::bigint)
             ON CONFLICT (company_id) DO UPDATE
               SET series = EXCLUDED.series, current_number = EXCLUDED.current_number,
                   numbering_checked_at = NULL, updated_at = now()`,
            [companyId, series, initialDpsNumber(environment)],
          );
          await queryRunner.commitTransaction();
          return 'changed';
        }
        const rows: { dps_series: string }[] = await queryRunner.query(
          `SELECT c.dps_series FROM ${companies} c
           WHERE c.id = $1 AND c.tenant_id = $2 AND c.environment = $3 AND c.deleted_at IS NULL`,
          [companyId, tenantId, environment],
        );
        await queryRunner.commitTransaction();
        if (!rows.length)
          throw new NotFoundException({
            code: 'RESOURCE_NOT_FOUND',
            message: 'Resource not found',
          });
        return rows[0].dps_series === series ? 'unchanged' : 'locked';
      } catch (e) {
        if (queryRunner.isTransactionActive)
          await queryRunner.rollbackTransaction();
        throw e;
      } finally {
        await queryRunner.release();
      }
    });
  }
}
