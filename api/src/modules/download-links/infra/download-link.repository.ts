import { Injectable } from '@nestjs/common';
import { IsNull } from 'typeorm';
import {
  runAsSystem,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { InvoiceDownloadLinkOrmEntity } from './invoice-download-link.orm-entity';

export type DownloadLinkKind = 'nfse' | 'nfe' | 'nfce';

export interface DownloadLinkRecord {
  tenantId: string;
  environment: ExecutionEnvironment;
  kind: DownloadLinkKind;
  invoiceId: string;
  tokenHash: string;
  tokenCiphertext: string;
}

const toRecord = (row: InvoiceDownloadLinkOrmEntity): DownloadLinkRecord => ({
  tenantId: row.tenantId,
  environment: row.environment as ExecutionEnvironment,
  kind: row.invoiceKind as DownloadLinkKind,
  invoiceId: row.invoiceId,
  tokenHash: row.tokenHash,
  tokenCiphertext: row.tokenCiphertext,
});

/** The links of the notes. Reads and writes of a workspace run under its tenant; only the public lookup is a system read. */
@Injectable()
export class DownloadLinkRepository {
  constructor(private readonly db: TypeOrmRepositoryHelper) {}

  private repo() {
    return this.db.repository(InvoiceDownloadLinkOrmEntity);
  }

  findActive(
    tenantId: string,
    kind: DownloadLinkKind,
    invoiceId: string,
  ): Promise<DownloadLinkRecord | null> {
    return runWithTenant(tenantId, async () => {
      const row = await this.repo().findOne({
        where: {
          tenantId,
          invoiceKind: kind,
          invoiceId,
          revokedAt: IsNull(),
        },
      });
      return row ? toRecord(row) : null;
    });
  }

  /** True only for the call that stored it: a second one for the same note (a race) is ignored. */
  insert(record: DownloadLinkRecord): Promise<boolean> {
    return runWithTenant(record.tenantId, async () => {
      const result = await this.repo()
        .createQueryBuilder()
        .insert()
        .values({
          tenantId: record.tenantId,
          environment: record.environment,
          invoiceKind: record.kind,
          invoiceId: record.invoiceId,
          tokenHash: record.tokenHash,
          tokenCiphertext: record.tokenCiphertext,
        })
        .orIgnore()
        .returning('id')
        .execute();
      return Array.isArray(result.raw) && result.raw.length > 0;
    });
  }

  revokeActive(
    tenantId: string,
    kind: DownloadLinkKind,
    invoiceId: string,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      await this.repo()
        .createQueryBuilder()
        .update()
        .set({ revokedAt: () => 'now()' })
        .where(
          'tenant_id = :tenantId AND invoice_kind = :kind AND invoice_id = :invoiceId AND revoked_at IS NULL',
          { tenantId, kind, invoiceId },
        )
        .execute();
    });
  }

  /** The token is the credential: it is how the workspace is discovered, so this runs as the system. A revoked link is not found. */
  findActiveByTokenHash(tokenHash: string): Promise<DownloadLinkRecord | null> {
    return runAsSystem('download-link', async () => {
      const row = await this.repo().findOne({
        where: { tokenHash, revokedAt: IsNull() },
      });
      return row ? toRecord(row) : null;
    });
  }
}
