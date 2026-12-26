import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runAsSystem } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { SHARED_PERIOD_SLUG } from '@/modules/billing/domain/billing.repository';

export type DirectoryWorkspace = {
  id: string;
  name: string | null;
  ownerUserId: string | null;
  billingTenantId: string | null;
  monthlyLimit: number | null;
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
 * The few reads and the one write that cross a payer and its shared workspaces. They need a system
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

  /** Every workspace that spends this payer's plan, with its use in the period. */
  async consumption(
    payerId: string,
    period: { id: string; periodStart: Date },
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
        WHERE t.billing_tenant_id = $1
        ORDER BY t.created_at, t.id`,
      [payerId, period.id, SHARED_PERIOD_SLUG, period.periodStart],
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
