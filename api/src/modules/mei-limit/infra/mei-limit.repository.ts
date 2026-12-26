import { Injectable } from '@nestjs/common';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { requireTenantId } from '@/infra/persistence/typeorm/tenant-scope';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import { CompanyFiscalProfileOrmEntity } from '@/modules/company/infra/company-fiscal-profile.orm-entity';
import { CompanyOrmEntity } from '@/modules/company/infra/company.orm-entity';
import { NfeDocumentOrmEntity } from '@/modules/nfe/infra/nfe-document.orm-entity';
import { InvoiceOrmEntity } from '@/modules/invoice/infra/invoice.orm-entity';
import { PortalDocumentOrmEntity } from '@/modules/portal-sync/infra/portal-document.orm-entity';
import { toCents, type RevenueCents } from '../domain/mei-limit';
import {
  IMeiLimitRepository,
  type MeiCompanyRef,
  type PortalNoteInput,
} from '../domain/mei-limit.repository';
import { MeiLimitNoticeOrmEntity } from './mei-limit-notice.orm-entity';
import { MeiManualRevenueOrmEntity } from './mei-manual-revenue.orm-entity';
import { PortalIssuedNoteOrmEntity } from './portal-issued-note.orm-entity';

const TIME_ZONE = 'America/Sao_Paulo';

/**
 * Year revenue of a company, by source, and the small tables the limit owns. Raw SQL: one query per
 * source over tables of other modules. Only the live environment is ever counted.
 */
@Injectable()
export class MeiLimitRepository extends IMeiLimitRepository {
  constructor(private readonly db: TypeOrmRepositoryHelper) {
    super();
  }

  private table(entity: new () => object): string {
    return this.db.manager().connection.getMetadata(entity).tablePath;
  }

  /**
   * A. Notes Corvo issued: authorized (a cancelled one is not), live, emitted in the year
   *    (America/Sao_Paulo). NFS-e by its service value, NF-e and NFC-e by `vNF`.
   * B. NFS-e the portal feed shows the company issued, that are not Corvo's (by access key) and that
   *    the portal did not cancel later.
   * C. What the MEI typed as billed outside Corvo.
   */
  revenue(
    tenantId: string,
    companyId: string,
    year: number,
    cancelEventTypes: readonly string[],
  ): Promise<RevenueCents> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const invoices = this.table(InvoiceOrmEntity);
      const documents = this.table(NfeDocumentOrmEntity);
      const notes = this.table(PortalIssuedNoteOrmEntity);
      const portal = this.table(PortalDocumentOrmEntity);
      const manual = this.table(MeiManualRevenueOrmEntity);
      const start = `${year}-01-01`;
      const end = `${year + 1}-01-01`;
      const [row] = await this.db
        .manager()
        .query<Array<{ corvo: string; portal: string; manual: string }>>(
          `SELECT
           (SELECT COALESCE(SUM(i.amount), 0) FROM ${invoices} i
             WHERE i.tenant_id = $1 AND i.company_id = $2 AND i.environment = 'live' AND i.status = 'authorized'
               AND COALESCE(i.issued_at, i.authorized_at) >= ($3::timestamp AT TIME ZONE '${TIME_ZONE}')
               AND COALESCE(i.issued_at, i.authorized_at) < ($4::timestamp AT TIME ZONE '${TIME_ZONE}'))
           + (SELECT COALESCE(SUM((d.totals->>'vNF')::numeric), 0) FROM ${documents} d
             WHERE d.tenant_id = $1 AND d.company_id = $2 AND d.environment = 'live' AND d.status = 'authorized'
               AND COALESCE(d.issued_at, d.authorized_at) >= ($3::timestamp AT TIME ZONE '${TIME_ZONE}')
               AND COALESCE(d.issued_at, d.authorized_at) < ($4::timestamp AT TIME ZONE '${TIME_ZONE}'))
           AS corvo,
           (SELECT COALESCE(SUM(n.amount), 0) FROM ${notes} n
             WHERE n.tenant_id = $1 AND n.company_id = $2 AND n.environment = 'live'
               AND n.issued_at >= ($3::timestamp AT TIME ZONE '${TIME_ZONE}')
               AND n.issued_at < ($4::timestamp AT TIME ZONE '${TIME_ZONE}')
               AND NOT EXISTS (SELECT 1 FROM ${invoices} i
                 WHERE i.tenant_id = n.tenant_id AND i.company_id = n.company_id AND i.access_key = n.access_key)
               AND NOT EXISTS (SELECT 1 FROM ${portal} p
                 WHERE p.company_id = n.company_id AND p.environment = n.environment AND p.access_key = n.access_key
                   AND p.document_type = 'EVENTO' AND p.event_type = ANY($5::text[])))
           AS portal,
           (SELECT COALESCE(SUM(m.amount), 0) FROM ${manual} m
             WHERE m.tenant_id = $1 AND m.company_id = $2 AND m.year = $6)
           AS manual`,
          [tenantId, companyId, start, end, [...cancelEventTypes], year],
        );
      return {
        corvo: toCents(Number(row.corvo)),
        portal: toCents(Number(row.portal)),
        manual: toCents(Number(row.manual)),
      };
    });
  }

  setManualRevenue(
    tenantId: string,
    companyId: string,
    year: number,
    amount: number,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      await this.db.manager().query(
        `INSERT INTO ${this.table(MeiManualRevenueOrmEntity)} (tenant_id, company_id, year, amount)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (company_id, year) DO UPDATE SET amount = EXCLUDED.amount, updated_at = now()`,
        [tenantId, companyId, year, amount.toFixed(2)],
      );
    });
  }

  /**
   * Remembers an NFS-e of the portal feed, when the company itself is its provider (the CNPJ is in the
   * access key). Writing the same key again changes nothing.
   */
  recordPortalNote(tenantId: string, note: PortalNoteInput): Promise<void> {
    return runWithTenant(tenantId, async () => {
      await this.db.manager().query(
        `INSERT INTO ${this.table(PortalIssuedNoteOrmEntity)} (tenant_id, company_id, environment, access_key, issued_at, amount)
         SELECT c.tenant_id, c.id, c.environment, $4, $5, $6
         FROM ${this.table(CompanyOrmEntity)} c
         WHERE c.id = $2 AND c.tenant_id = $1 AND c.environment = $3
           AND upper(regexp_replace(c.tax_id, '[^0-9A-Za-z]', '', 'g')) = $7
         ON CONFLICT (company_id, environment, access_key) DO NOTHING`,
        [
          tenantId,
          note.companyId,
          note.environment,
          note.accessKey,
          note.issuedAt,
          note.amount.toFixed(2),
          note.issuerTaxId,
        ],
      );
    });
  }

  /** Live companies of the workspace whose current fiscal profile is MEI. */
  listLiveMeiCompanies(tenantId: string): Promise<MeiCompanyRef[]> {
    return runWithTenant(tenantId, async () => {
      const rows = await this.db
        .manager()
        .query<
          Array<{ id: string; legal_name: string; opening_date: string | null }>
        >(
          `SELECT c.id, c.legal_name, to_char(c.opening_date, 'YYYY-MM-DD') AS opening_date
         FROM ${this.table(CompanyOrmEntity)} c
         WHERE c.tenant_id = $1 AND c.environment = 'live' AND c.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM ${this.table(CompanyFiscalProfileOrmEntity)} p
             WHERE p.company_id = c.id AND p.valid_until IS NULL AND p.tax_regime = 'MEI')`,
          [tenantId],
        );
      return rows.map((r) => ({
        id: r.id,
        legalName: r.legal_name,
        openingDate: r.opening_date,
      }));
    });
  }

  /** True only for the call that recorded it: a second worker or a re-run gets false. */
  claimNotice(
    tenantId: string,
    companyId: string,
    year: number,
    level: 80 | 100,
  ): Promise<boolean> {
    return runWithTenant(tenantId, async () => {
      const result = await this.db
        .repository(MeiLimitNoticeOrmEntity)
        .createQueryBuilder()
        .insert()
        .values({ tenantId, companyId, year, level })
        .orIgnore()
        .returning('id')
        .execute();
      return Array.isArray(result.raw) && result.raw.length > 0;
    });
  }

  /** Gives the claim back when the e-mail could not be queued, so the next run tries again. */
  releaseNotice(
    tenantId: string,
    companyId: string,
    year: number,
    level: 80 | 100,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      await this.db
        .repository(MeiLimitNoticeOrmEntity)
        .delete({ tenantId, companyId, year, level });
    });
  }
}
