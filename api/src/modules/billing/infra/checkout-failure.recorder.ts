import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runWithoutDatabaseScope } from '@/infra/persistence/typeorm/tenant-context.storage';

export interface CheckoutFailure {
  tenantId: string;
  provider: 'stripe' | 'woovi';
  kind: 'plan' | 'avulso';
  /** A code or error name, never a message from the provider (it may carry customer data). */
  reason: string;
}

/**
 * Leaves a queryable trace of a checkout that failed on our side or at the payment provider, for the
 * business watchdog (`checkout_com_erro`). Written outside the request's database scope, so the
 * record survives even when the request itself is rolled back. It never throws: the customer already
 * has an error, losing the trace must not change it.
 */
@Injectable()
export class CheckoutFailureRecorder {
  private readonly logger = new Logger(CheckoutFailureRecorder.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async record(failure: CheckoutFailure): Promise<void> {
    try {
      const options = this.dataSource.options;
      const schema =
        ('schema' in options && typeof options.schema === 'string'
          ? options.schema
          : undefined) ?? 'corvo';
      if (!/^[a-z_][a-z0-9_]*$/i.test(schema))
        throw new Error('Invalid PostgreSQL schema name');
      await runWithoutDatabaseScope(() =>
        this.dataSource.query(
          `INSERT INTO "${schema}"."checkout_failures" (tenant_id, provider, kind, reason) VALUES ($1, $2, $3, $4)`,
          [
            failure.tenantId,
            failure.provider,
            failure.kind,
            failure.reason.slice(0, 200),
          ],
        ),
      );
    } catch (error: unknown) {
      this.logger.warn(
        { event: 'checkout_failure_not_recorded', err: error },
        'Could not record the checkout failure',
      );
    }
  }
}
