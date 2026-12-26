import { Injectable } from '@nestjs/common';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { requireTenantId } from '@/infra/persistence/typeorm/tenant-scope';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import { InvoiceEventOrmEntity } from '@/modules/invoice/infra/invoice-event.orm-entity';
import { InvoiceOrmEntity } from '@/modules/invoice/infra/invoice.orm-entity';
import { NfeDocumentHistoryOrmEntity } from '@/modules/nfe/infra/nfe-document-history.orm-entity';
import { NfeDocumentOrmEntity } from '@/modules/nfe/infra/nfe-document.orm-entity';
import { ManualReviewWarningOrmEntity } from './manual-review-warning.orm-entity';

export type ReviewDocumentType = 'nfse' | 'nfe' | 'nfce';
export type WarningStage = 1 | 2;

/** A live note in manual review that is due a warning it has not got yet. */
export interface DueWarning {
  documentType: ReviewDocumentType;
  documentId: string;
  stage: WarningStage;
  enteredAt: Date;
  /** The note's number (DPS number for an NFS-e), when it has one. */
  number: string | null;
  /** What the authority or the system last said about the note. */
  reason: string | null;
}

/** What was warned already, and which live notes are due. Raw SQL: one query over both tables. */
@Injectable()
export class ManualReviewWarningRepository {
  constructor(private readonly db: TypeOrmRepositoryHelper) {}

  private table(entity: new () => object): string {
    return this.db.manager().connection.getMetadata(entity).tablePath;
  }

  /**
   * Live notes in manual review since at least `firstDays` days, with the highest stage they reached
   * (2 from `lastDays` days on) and no warning recorded for that stage and that stay in review.
   */
  due(
    tenantId: string,
    firstDays: number,
    lastDays: number,
    now: Date,
    limit = 100,
  ): Promise<DueWarning[]> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const invoices = this.table(InvoiceOrmEntity);
      const events = this.table(InvoiceEventOrmEntity);
      const documents = this.table(NfeDocumentOrmEntity);
      const history = this.table(NfeDocumentHistoryOrmEntity);
      const warnings = this.table(ManualReviewWarningOrmEntity);
      const rows = await this.db.manager().query<
        Array<{
          type: ReviewDocumentType;
          id: string;
          stage: number;
          entered_at: Date;
          number: string | null;
          reason: string | null;
        }>
      >(
        `WITH review AS (
           SELECT 'nfse' AS type, i.id, i.dps_number::text AS number, i.last_error_message AS reason,
             (SELECT max(e.created_at) FROM ${events} e WHERE e.invoice_id = i.id AND e.to_status = 'manual_review') AS entered_at
           FROM ${invoices} i
           WHERE i.tenant_id = $1 AND i.environment = 'live' AND i.status = 'manual_review'
           UNION ALL
           SELECT CASE WHEN d.model = 65 THEN 'nfce' ELSE 'nfe' END, d.id, d.number::text, d.last_error_message,
             (SELECT max(h.created_at) FROM ${history} h WHERE h.document_id = d.id AND h.to_status = 'manual_review')
           FROM ${documents} d
           WHERE d.tenant_id = $1 AND d.environment = 'live' AND d.status = 'manual_review'
         ), staged AS (
           SELECT *, CASE WHEN entered_at <= $4::timestamptz - make_interval(days => $3) THEN 2
                          WHEN entered_at <= $4::timestamptz - make_interval(days => $2) THEN 1
                          ELSE 0 END AS stage
           FROM review WHERE entered_at IS NOT NULL
         )
         SELECT s.type, s.id, s.stage, s.entered_at, s.number, s.reason
         FROM staged s
         WHERE s.stage > 0 AND NOT EXISTS (
           SELECT 1 FROM ${warnings} w
           WHERE w.document_id = s.id AND w.stage = s.stage AND w.entered_at = s.entered_at
         )
         ORDER BY s.entered_at
         LIMIT $5`,
        [tenantId, firstDays, lastDays, now, limit],
      );
      return rows.map((row) => ({
        documentType: row.type,
        documentId: row.id,
        stage: row.stage as WarningStage,
        enteredAt: new Date(row.entered_at),
        number: row.number,
        reason: row.reason,
      }));
    });
  }

  /** True only for the call that recorded it: a second worker or a re-run gets false. */
  claim(tenantId: string, warning: DueWarning): Promise<boolean> {
    return runWithTenant(tenantId, async () => {
      const result = await this.db
        .repository(ManualReviewWarningOrmEntity)
        .createQueryBuilder()
        .insert()
        .values({
          tenantId,
          documentType: warning.documentType,
          documentId: warning.documentId,
          stage: warning.stage,
          enteredAt: warning.enteredAt,
        })
        .orIgnore()
        .returning('id')
        .execute();
      return Array.isArray(result.raw) && result.raw.length > 0;
    });
  }

  /** Gives the claim back when the e-mail could not be queued, so the next run tries again. */
  release(tenantId: string, warning: DueWarning): Promise<void> {
    return runWithTenant(tenantId, async () => {
      await this.db.repository(ManualReviewWarningOrmEntity).delete({
        tenantId,
        documentId: warning.documentId,
        stage: warning.stage,
        enteredAt: warning.enteredAt,
      });
    });
  }
}
