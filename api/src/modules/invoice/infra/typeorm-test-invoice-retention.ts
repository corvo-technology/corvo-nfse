import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import {
  runAsSystem,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  DOCUMENT_STORAGE,
  type IDocumentStorage,
} from '@/infra/storage/domain/document-storage';
import type { ITestInvoiceRetention } from '../domain/test-invoice-retention';

/** Invoices deleted per transaction, per tenant. Small on purpose: the transactions stay short. */
export const TEST_INVOICE_BATCH_SIZE = 500;
/** Most batches per tenant and kind in one run; the rest waits for the next night. */
export const TEST_INVOICE_MAX_BATCHES = 20;

const DAY_MS = 24 * 60 * 60 * 1000;

type Kind = 'nfse' | 'nfe';

/**
 * Only invoices that are done can go: NFS-e `authorized`, `cancelled`, `rejected`, `failed`; NF-e and
 * NFC-e (the same table, model 55 and 65) the same plus `denied` and `discarded`. A note still queued,
 * processing, waiting for a retry, in review or being cancelled is never touched, and neither is one
 * that still has a `pending` or `claimed` outbox message. `updated_at` is the last time the note changed.
 */
const FINAL_STATUSES: Record<Kind, string> = {
  nfse: `'authorized','cancelled','rejected','failed'`,
  nfe: `'authorized','cancelled','rejected','denied','discarded'`,
};

/**
 * What goes with an invoice (the customer directory, the company, the number sequences
 * `nfse_dps_sequences` and `nfe_number_sequences` and the NF-e inutilizations are never touched, so a
 * deleted number can never be issued again):
 *  - deleted: events, history, items, fiscal snapshots and reconciliations (their foreign keys cascade),
 *    outbox messages, download links and webhook deliveries of the invoice;
 *  - kept, with the reference emptied: credit ledger rows (`credit_transactions`), import rows,
 *    sales platform operations and schedule runs, so their own history stays.
 * The files in the storage go after the transaction commits.
 */
@Injectable()
export class TypeOrmTestInvoiceRetention implements ITestInvoiceRetention {
  private readonly logger = new Logger('TestInvoiceRetention');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(DOCUMENT_STORAGE) private readonly storage: IDocumentStorage,
  ) {}

  async purge(enabled: boolean, now: Date, keepDays: number): Promise<void> {
    const options = this.dataSource.options;
    const schema = this.dataSource.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
    const before = new Date(now.getTime() - keepDays * DAY_MS);
    for (const kind of ['nfse', 'nfe'] as const) {
      const startedAt = Date.now();
      const table = this.table(schema, kind);
      const rule = `test environment ${kind === 'nfse' ? 'NFS-e' : 'NF-e and NFC-e'} in a final state, older than ${keepDays} days`;
      try {
        const tenants = await runAsSystem('data_retention', () =>
          this.dataSource.query<{ tenant_id: string; n: string }[]>(
            `SELECT i.tenant_id, count(*) AS n FROM ${table} i WHERE ${this.candidate(schema, kind)} GROUP BY i.tenant_id`,
            [before],
          ),
        );
        const matched = tenants.reduce((sum, row) => sum + Number(row.n), 0);
        let deleted = 0;
        let files = 0;
        if (enabled) {
          for (const { tenant_id } of tenants) {
            const done = await this.purgeTenant(
              schema,
              kind,
              tenant_id,
              before,
            );
            deleted += done.deleted;
            files += done.files;
          }
        }
        this.logger.log({
          event: 'data_retention',
          table,
          rule,
          dryRun: !enabled,
          matched,
          deleted,
          filesDeleted: files,
          durationMs: Date.now() - startedAt,
        });
      } catch (error) {
        this.logger.error({
          event: 'data_retention_failed',
          table,
          rule,
          error: String(error),
        });
      }
    }
  }

  private table(schema: string, kind: Kind): string {
    return `${schema}.${kind === 'nfse' ? 'nfse_invoices' : 'nfe_documents'}`;
  }

  /** The rows that may go; `i` is the invoice table, `$1` the cut-off date. */
  private candidate(schema: string, kind: Kind): string {
    return `i.environment = 'test' AND i.status IN (${FINAL_STATUSES[kind]}) AND i.updated_at < $1
      AND NOT EXISTS (
        SELECT 1 FROM ${schema}.outbox_messages live
        WHERE live.tenant_id = i.tenant_id AND live.aggregate_id = i.id
          AND live.status IN ('pending','claimed'))`;
  }

  private async purgeTenant(
    schema: string,
    kind: Kind,
    tenantId: string,
    before: Date,
  ): Promise<{ deleted: number; files: number }> {
    let deleted = 0;
    let files = 0;
    for (let batch = 0; batch < TEST_INVOICE_MAX_BATCHES; batch++) {
      let ids: string[];
      try {
        ids = await runWithTenant(tenantId, () =>
          this.dataSource.transaction((manager) =>
            this.deleteBatch(manager, schema, kind, tenantId, before),
          ),
        );
      } catch (error) {
        this.logger.error({
          event: 'data_retention_failed',
          table: this.table(schema, kind),
          tenantId,
          error: String(error),
        });
        break;
      }
      deleted += ids.length;
      // The database is already committed: a failed file is only logged, never rolled back.
      for (const id of ids) {
        try {
          files += await this.storage.deleteDocumentFiles(
            tenantId,
            'test',
            kind,
            id,
          );
        } catch (error) {
          this.logger.warn({
            event: 'data_retention_file_failed',
            kind,
            tenantId,
            invoiceId: id,
            error: String(error),
          });
        }
      }
      if (ids.length < TEST_INVOICE_BATCH_SIZE) break;
    }
    return { deleted, files };
  }

  /** One transaction: locks a batch of old invoices, removes what belongs to them, then the invoices. */
  private async deleteBatch(
    manager: EntityManager,
    schema: string,
    kind: Kind,
    tenantId: string,
    before: Date,
  ): Promise<string[]> {
    const table = this.table(schema, kind);
    const rows = await manager.query<{ id: string }[]>(
      `SELECT i.id FROM ${table} i
       WHERE i.tenant_id = $2 AND ${this.candidate(schema, kind)}
       ORDER BY i.id LIMIT ${TEST_INVOICE_BATCH_SIZE} FOR UPDATE OF i SKIP LOCKED`,
      [before, tenantId],
    );
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return [];
    const run = (sql: string) => manager.query(sql, [tenantId, ids]);
    // Foreign keys without a cascade first: the credit ledger keeps its rows, only the pointer goes.
    await run(
      kind === 'nfse'
        ? `UPDATE ${schema}.credit_transactions SET reserved_invoice_id = NULL WHERE tenant_id = $1 AND reserved_invoice_id = ANY($2::uuid[])`
        : `UPDATE ${schema}.credit_transactions SET reserved_nfe_document_id = NULL WHERE tenant_id = $1 AND reserved_nfe_document_id = ANY($2::uuid[])`,
    );
    // References with no foreign key: history that stays, without the pointer.
    await run(
      `UPDATE ${schema}.import_rows SET invoice_id = NULL WHERE tenant_id = $1 AND invoice_id = ANY($2::uuid[])`,
    );
    await run(
      `UPDATE ${schema}.integration_operations SET invoice_id = NULL WHERE tenant_id = $1 AND invoice_id = ANY($2::uuid[])`,
    );
    await run(
      `UPDATE ${schema}.invoice_schedule_runs SET invoice_id = NULL WHERE tenant_id = $1 AND invoice_id = ANY($2::uuid[])`,
    );
    // Rows that belong only to the invoice.
    await run(
      `DELETE FROM ${schema}.outbox_messages WHERE tenant_id = $1 AND aggregate_id = ANY($2::uuid[])`,
    );
    await run(
      `DELETE FROM ${schema}.invoice_download_links WHERE tenant_id = $1 AND invoice_id = ANY($2::uuid[])`,
    );
    await run(
      `DELETE FROM ${schema}.webhook_deliveries WHERE tenant_id = $1 AND (invoice_id = ANY($2::uuid[]) OR document_id = ANY($2::uuid[]))`,
    );
    // A payer's copies of these events belong to another workspace: only the system may see them.
    await manager.query(
      "SELECT set_config('app.system_context', 'on', true)",
    );
    await run(
      `DELETE FROM ${schema}.webhook_deliveries WHERE workspace_id = $1 AND (invoice_id = ANY($2::uuid[]) OR document_id = ANY($2::uuid[]))`,
    );
    await manager.query(
      "SELECT set_config('app.system_context', 'off', true)",
    );
    // The invoice; events, history, items, snapshots and reconciliations follow by cascade.
    await run(
      `DELETE FROM ${table} WHERE tenant_id = $1 AND environment = 'test' AND id = ANY($2::uuid[])`,
    );
    return ids;
  }
}
