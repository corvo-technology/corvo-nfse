import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runAsSystem } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { TenantOrmEntity } from '@/infra/persistence/typeorm/entities/tenant.orm-entity';
import { queryCursorPage } from '@/shared/http/keyset-pagination';
import type { CursorPage, CursorQuery } from '@/shared/http/pagination';
import { SHARED_PERIOD_SLUG } from '@/modules/billing/domain/billing.repository';

export type DirectoryWorkspace = {
  id: string;
  name: string | null;
  ownerUserId: string | null;
  billingTenantId: string | null;
  monthlyLimit: number | null;
};

/** A workspace that spends a payer's plan, as the public API sees it. */
export type SharedWorkspace = {
  id: string;
  name: string | null;
  externalId: string | null;
  monthlyLimit: number | null;
  createdAt: Date;
  deletionScheduledAt: Date | null;
};

export type SharedWorkspaceChange = {
  name?: string;
  externalId?: string;
  monthlyLimit?: number | null;
};

export type SharedConsumption = {
  id: string;
  name: string | null;
  monthlyLimit: number | null;
  /** Authorized plus reserved, whatever paid. */
  used: number;
  /** How many of those came out of the payer's plan period. */
  planPaid: number;
};

/**
 * The few reads and writes that cross a payer and its shared workspaces. They need a system
 * scope, so every statement names the tenant it is about; no customer or document data is read.
 */
@Injectable()
export class SharedPlanDirectory {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly transactions: TypeOrmTransactionContext,
  ) {}

  private table(name: string): string {
    const options = this.dataSource.options;
    const schema = 'schema' in options ? (options.schema ?? 'corvo') : 'corvo';
    return `${this.dataSource.driver.escape(schema)}.${name}`;
  }

  private query<T>(sql: string, args: unknown[]): Promise<T> {
    return runAsSystem('shared-plan', async () =>
      (this.transactions.getManager() ?? this.dataSource.manager).query<T>(
        sql,
        args,
      ),
    );
  }

  async workspace(tenantId: string): Promise<DirectoryWorkspace | null> {
    const rows = await this.query<DirectoryWorkspace[]>(
      `SELECT id, name, owner_user_id AS "ownerUserId", billing_tenant_id AS "billingTenantId",
              monthly_note_limit AS "monthlyLimit"
         FROM ${this.table('tenants')} WHERE id = $1`,
      [tenantId],
    );
    return rows[0] ?? null;
  }

  /**
   * True when the workspace spends this payer's plan and still exists: the only condition under
   * which the payer's API key may act in it.
   */
  async isSharedWith(tenantId: string, payerId: string): Promise<boolean> {
    const rows = await this.query<unknown[]>(
      `SELECT 1 FROM ${this.table('tenants')}
        WHERE id = $1 AND billing_tenant_id = $2 AND deletion_started_at IS NULL`,
      [tenantId, payerId],
    );
    return rows.length > 0;
  }

  /** One of this payer's workspaces, by id or by the caller's reference. */
  async shared(
    payerId: string,
    by: { id: string } | { externalId: string },
  ): Promise<SharedWorkspace | null> {
    const [column, value] =
      'id' in by ? ['id', by.id] : ['external_id', by.externalId];
    const rows = await this.query<SharedWorkspace[]>(
      `SELECT id, name, external_id AS "externalId", monthly_note_limit AS "monthlyLimit",
              created_at AS "createdAt", deletion_scheduled_at AS "deletionScheduledAt"
         FROM ${this.table('tenants')}
        WHERE billing_tenant_id = $1 AND ${column} = $2 AND deletion_started_at IS NULL`,
      [payerId, value],
    );
    return rows[0] ?? null;
  }

  /** The workspaces that spend this payer's plan, newest first. */
  listPage(
    payerId: string,
    options: CursorQuery,
    externalId?: string,
  ): Promise<CursorPage<SharedWorkspace>> {
    return runAsSystem('shared-plan', () => {
      const query = this.dataSource
        .getRepository(TenantOrmEntity)
        .createQueryBuilder('tenant')
        .where('tenant.billing_tenant_id = :payerId', { payerId })
        .andWhere('tenant.deletion_started_at IS NULL');
      if (externalId !== undefined)
        query.andWhere('tenant.external_id = :externalId', { externalId });
      return queryCursorPage(
        query,
        options,
        ['shared-workspaces', payerId, externalId ?? null],
        (tenant) => ({
          id: tenant.id,
          name: tenant.name,
          externalId: tenant.externalId ?? null,
          monthlyLimit: tenant.monthlyNoteLimit ?? null,
          createdAt: tenant.createdAt,
          deletionScheduledAt: tenant.deletionScheduledAt ?? null,
        }),
      );
    });
  }

  /** The caller's reference of each of this payer's workspaces. */
  async externalIds(payerId: string): Promise<Map<string, string | null>> {
    const rows = await this.query<{ id: string; externalId: string | null }[]>(
      `SELECT id, external_id AS "externalId" FROM ${this.table('tenants')}
        WHERE billing_tenant_id = $1`,
      [payerId],
    );
    return new Map(rows.map((row) => [row.id, row.externalId]));
  }

  /** False when the workspace is not one of this payer's. Only the given fields change. */
  async change(
    payerId: string,
    tenantId: string,
    change: SharedWorkspaceChange,
  ): Promise<boolean> {
    const columns = [
      ['name', change.name],
      ['external_id', change.externalId],
      ['monthly_note_limit', change.monthlyLimit],
    ].filter(([, value]) => value !== undefined);
    if (columns.length === 0) return true;
    const rows = await this.query<unknown[]>(
      `WITH changed AS (
         UPDATE ${this.table('tenants')}
            SET ${columns.map(([column], index) => `${column as string} = $${index + 3}`).join(', ')}, updated_at = now()
          WHERE id = $2 AND billing_tenant_id = $1 RETURNING id)
       SELECT id FROM changed`,
      [payerId, tenantId, ...columns.map(([, value]) => value)],
    );
    return rows.length > 0;
  }

  /** Every workspace that spends this payer's plan, with its use in the period. */
  async consumption(
    payerId: string,
    period: { id: string; periodStart: Date },
    /** Only these, for a page of the list. */
    tenantIds?: string[],
  ): Promise<SharedConsumption[]> {
    return this.query(
      `SELECT t.id, t.name, t.monthly_note_limit AS "monthlyLimit",
              COALESCE(p.authorized + p.reserved, 0)::int AS used,
              (SELECT count(*) FROM ${this.table('credit_transactions')} c
                WHERE c.tenant_id = t.id AND c.paid_by_tenant_id = $1 AND c.paid_period_id = $2
                  AND NOT EXISTS (SELECT 1 FROM ${this.table('credit_transactions')} r
                                   WHERE r.tenant_id = t.id AND r.related_transaction_id = c.id
                                     AND r.type = 'invoice_rejected'))::int AS "planPaid"
         FROM ${this.table('tenants')} t
         LEFT JOIN ${this.table('billing_usage_periods')} p
           ON p.tenant_id = t.id AND p.plan_slug = $3 AND p.period_start = $4
        WHERE t.billing_tenant_id = $1 AND ($5::uuid[] IS NULL OR t.id = ANY($5::uuid[]))
        ORDER BY t.created_at, t.id`,
      [
        payerId,
        period.id,
        SHARED_PERIOD_SLUG,
        period.periodStart,
        tenantIds ?? null,
      ],
    );
  }

  /** False when the workspace is not one of this payer's. */
  async setLimit(
    payerId: string,
    tenantId: string,
    monthlyLimit: number | null,
  ): Promise<boolean> {
    const rows = await this.query<unknown[]>(
      `WITH changed AS (
         UPDATE ${this.table('tenants')} SET monthly_note_limit = $3, updated_at = now()
          WHERE id = $2 AND billing_tenant_id = $1 RETURNING id)
       SELECT id FROM changed`,
      [payerId, tenantId, monthlyLimit],
    );
    return rows.length > 0;
  }
}
