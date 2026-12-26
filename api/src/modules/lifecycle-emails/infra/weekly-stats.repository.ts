import { Injectable } from '@nestjs/common';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import { CertificateOrmEntity } from '@/modules/certificate/infra/certificate.orm-entity';
import { CompanyOrmEntity } from '@/modules/company/infra/company.orm-entity';
import { InvoiceOrmEntity } from '@/modules/invoice/infra/invoice.orm-entity';
import { NfeDocumentOrmEntity } from '@/modules/nfe/infra/nfe-document.orm-entity';

export type DocumentType = 'nfse' | 'nfe' | 'nfce';

/** Live notes authorized in a window, grouped by kind of note and company. Values in cents. */
export type IssuedRow = {
  type: DocumentType;
  companyId: string;
  count: number;
  totalCents: number;
};

export type CustomerTotal = { name: string; totalCents: number };

export type ExpiringCertificate = {
  companyId: string;
  companyName: string;
  validUntil: Date;
};

const CUSTOMER_CANDIDATES = 10;

/**
 * Read-only numbers for the weekly summary. Always called inside the workspace's scope.
 * Everything here is live only (never the test environment), and "issued" means authorized and
 * not cancelled: a cancelled note has the status `cancelled`, so the status filter leaves it out.
 */
@Injectable()
export class WeeklyStatsRepository {
  constructor(private readonly db: TypeOrmRepositoryHelper) {}

  private nfse() {
    return this.db.repository(InvoiceOrmEntity);
  }

  private docs() {
    return this.db.repository(NfeDocumentOrmEntity);
  }

  /** Live notes authorized in [from, to): NFS-e, NF-e (model 55) and NFC-e (model 65). */
  issuedBetween(tenantId: string, from: Date, to: Date): Promise<IssuedRow[]> {
    return runWithTenant(tenantId, async () => {
      const nfse = await this.nfse()
        .createQueryBuilder('inv')
        .select('inv.company_id', 'companyId')
        .addSelect('COUNT(*)', 'count')
        .addSelect('COALESCE(SUM(inv.amount), 0)', 'total')
        .where('inv.tenant_id = :tenantId', { tenantId })
        .andWhere("inv.environment = 'live' AND inv.status = 'authorized'")
        .andWhere('inv.authorized_at >= :from AND inv.authorized_at < :to', {
          from,
          to,
        })
        .groupBy('inv.company_id')
        .getRawMany<{ companyId: string; count: string; total: string }>();
      const docs = await this.docs()
        .createQueryBuilder('doc')
        .select('doc.company_id', 'companyId')
        .addSelect('doc.model', 'model')
        .addSelect('COUNT(*)', 'count')
        .addSelect("COALESCE(SUM((doc.totals->>'vNF')::numeric), 0)", 'total')
        .where('doc.tenant_id = :tenantId', { tenantId })
        .andWhere("doc.environment = 'live' AND doc.status = 'authorized'")
        .andWhere('doc.authorized_at >= :from AND doc.authorized_at < :to', {
          from,
          to,
        })
        .groupBy('doc.company_id')
        .addGroupBy('doc.model')
        .getRawMany<{
          companyId: string;
          model: number | string;
          count: string;
          total: string;
        }>();
      return [
        ...nfse.map((row): IssuedRow => ({
          type: 'nfse',
          companyId: row.companyId,
          count: Number(row.count),
          totalCents: Math.round(Number(row.total) * 100),
        })),
        ...docs.map((row): IssuedRow => ({
          type: Number(row.model) === 65 ? 'nfce' : 'nfe',
          companyId: row.companyId,
          count: Number(row.count),
          totalCents: Math.round(Number(row.total) * 100),
        })),
      ];
    });
  }

  /** The customers with the highest total in [from, to), across all kinds of note. Highest first. */
  topCustomers(
    tenantId: string,
    from: Date,
    to: Date,
    limit: number,
  ): Promise<CustomerTotal[]> {
    return runWithTenant(tenantId, async () => {
      const nfse = await this.nfse()
        .createQueryBuilder('inv')
        .select("inv.customer_snapshot ->> 'name'", 'name')
        .addSelect('SUM(inv.amount)', 'total')
        .where('inv.tenant_id = :tenantId', { tenantId })
        .andWhere("inv.environment = 'live' AND inv.status = 'authorized'")
        .andWhere('inv.authorized_at >= :from AND inv.authorized_at < :to', {
          from,
          to,
        })
        .andWhere("COALESCE(inv.customer_snapshot ->> 'name', '') <> ''")
        .groupBy("inv.customer_snapshot ->> 'name'")
        .orderBy('SUM(inv.amount)', 'DESC')
        .limit(CUSTOMER_CANDIDATES)
        .getRawMany<{ name: string; total: string }>();
      const docs = await this.docs()
        .createQueryBuilder('doc')
        .select("doc.recipient ->> 'name'", 'name')
        .addSelect("SUM((doc.totals->>'vNF')::numeric)", 'total')
        .where('doc.tenant_id = :tenantId', { tenantId })
        .andWhere("doc.environment = 'live' AND doc.status = 'authorized'")
        .andWhere('doc.authorized_at >= :from AND doc.authorized_at < :to', {
          from,
          to,
        })
        .andWhere("COALESCE(doc.recipient ->> 'name', '') <> ''")
        .groupBy("doc.recipient ->> 'name'")
        .orderBy("SUM((doc.totals->>'vNF')::numeric)", 'DESC')
        .limit(CUSTOMER_CANDIDATES)
        .getRawMany<{ name: string; total: string }>();
      return mergeCustomers(
        [...nfse, ...docs].map((row) => ({
          name: row.name,
          totalCents: Math.round(Number(row.total) * 100),
        })),
        limit,
      );
    });
  }

  /** Live notes rejected by the government that were created in [from, to). */
  rejectedBetween(tenantId: string, from: Date, to: Date): Promise<number> {
    return runWithTenant(tenantId, async () => {
      const nfse = await this.nfse()
        .createQueryBuilder('inv')
        .where('inv.tenant_id = :tenantId', { tenantId })
        .andWhere("inv.environment = 'live' AND inv.status = 'rejected'")
        .andWhere('inv.created_at >= :from AND inv.created_at < :to', {
          from,
          to,
        })
        .getCount();
      const docs = await this.docs()
        .createQueryBuilder('doc')
        .where('doc.tenant_id = :tenantId', { tenantId })
        .andWhere(
          "doc.environment = 'live' AND doc.status IN ('rejected', 'denied')",
        )
        .andWhere('doc.created_at >= :from AND doc.created_at < :to', {
          from,
          to,
        })
        .getCount();
      return nfse + docs;
    });
  }

  /** Live notes waiting for a decision right now (manual review), whatever the week they entered. */
  inManualReview(tenantId: string): Promise<number> {
    return runWithTenant(tenantId, async () => {
      const nfse = await this.nfse()
        .createQueryBuilder('inv')
        .where('inv.tenant_id = :tenantId', { tenantId })
        .andWhere("inv.environment = 'live' AND inv.status = 'manual_review'")
        .getCount();
      const docs = await this.docs()
        .createQueryBuilder('doc')
        .where('doc.tenant_id = :tenantId', { tenantId })
        .andWhere("doc.environment = 'live' AND doc.status = 'manual_review'")
        .getCount();
      return nfse + docs;
    });
  }

  /** Active certificates of live companies that end before `until` (already expired ones too), soonest first. */
  expiringCertificates(
    tenantId: string,
    until: Date,
  ): Promise<ExpiringCertificate[]> {
    return runWithTenant(tenantId, async () => {
      const rows = await this.db
        .repository(CertificateOrmEntity)
        .createQueryBuilder('cert')
        .innerJoin(
          CompanyOrmEntity,
          'company',
          'company.certificate_id = cert.id',
        )
        .select('company.id', 'companyId')
        .addSelect('company.legal_name', 'legalName')
        .addSelect('company.trade_name', 'tradeName')
        .addSelect('MAX(cert.valid_until)', 'validUntil')
        .where('company.tenant_id = :tenantId', { tenantId })
        .andWhere("company.environment = 'live' AND company.deleted_at IS NULL")
        .andWhere("cert.status IN ('active', 'expired')")
        .andWhere('cert.deleted_at IS NULL')
        .groupBy('company.id')
        .addGroupBy('company.legal_name')
        .addGroupBy('company.trade_name')
        .having('MAX(cert.valid_until) < :until', { until })
        .orderBy('MAX(cert.valid_until)', 'ASC')
        .getRawMany<{
          companyId: string;
          legalName: string;
          tradeName: string | null;
          validUntil: Date | string;
        }>();
      return rows.map((row) => ({
        companyId: row.companyId,
        companyName: row.tradeName?.trim() || row.legalName,
        validUntil: new Date(row.validUntil),
      }));
    });
  }

  /** Whether the workspace has any company registered. */
  hasCompany(tenantId: string): Promise<boolean> {
    return runWithTenant(tenantId, async () => {
      const count = await this.db
        .repository(CompanyOrmEntity)
        .createQueryBuilder('company')
        .where('company.tenant_id = :tenantId', { tenantId })
        .andWhere('company.deleted_at IS NULL')
        .getCount();
      return count > 0;
    });
  }

  /** Display names of the companies, for the per-company table. */
  companyNames(tenantId: string, ids: string[]): Promise<Map<string, string>> {
    return runWithTenant(tenantId, async () => {
      if (ids.length === 0) return new Map<string, string>();
      const rows = await this.db
        .repository(CompanyOrmEntity)
        .createQueryBuilder('company')
        .select(['company.id', 'company.legalName', 'company.tradeName'])
        .where('company.tenant_id = :tenantId', { tenantId })
        .andWhere('company.id IN (:...ids)', { ids })
        .getMany();
      return new Map<string, string>(
        rows.map((row) => [row.id, row.tradeName?.trim() || row.legalName]),
      );
    });
  }
}

/** Same name from two kinds of note adds up; highest total first. */
export function mergeCustomers(
  rows: CustomerTotal[],
  limit: number,
): CustomerTotal[] {
  const totals = new Map<string, number>();
  for (const row of rows)
    totals.set(row.name, (totals.get(row.name) ?? 0) + row.totalCents);
  return [...totals.entries()]
    .map(([name, totalCents]) => ({ name, totalCents }))
    .sort((a, b) => b.totalCents - a.totalCents)
    .slice(0, limit);
}
