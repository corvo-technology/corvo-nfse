import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { CertificateOrmEntity } from '@/modules/certificate/infra/certificate.orm-entity';
import {
  persistTenantEntity,
  requireTenantId,
  assertTenantOwnership,
} from '@/infra/persistence/typeorm/tenant-scope';
import { CursorPage, CursorQuery } from '@/shared/http/pagination';
import { queryCursorPage } from '@/shared/http/keyset-pagination';
import { UnprocessableEntityException } from '@nestjs/common';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { ICompanyRepository } from '../domain/company.repository';
import { Company, type ProxyStatus } from '../domain/company';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { CompanyMapper } from './company.mapper';
import { CompanyOrmEntity } from './company.orm-entity';
import type {
  MunicipalityAgreementAnswer,
  StoredMunicipalityAgreement,
} from '../domain/municipality-agreement';

@Injectable()
export class TypeOrmCompanyRepository implements ICompanyRepository {
  private readonly mapper = new CompanyMapper();

  async listPage(
    tenantId: string,
    options: CursorQuery & { proxyStatus?: ProxyStatus },
    environment: ExecutionEnvironment,
  ): Promise<CursorPage<Company>> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const query = this.repo
        .createQueryBuilder('company')
        .where('company.tenant_id = :tenantId', { tenantId })
        .andWhere('company.environment = :environment', { environment })
        .andWhere('company.deleted_at IS NULL');
      if (options.proxyStatus)
        // Only a company that points to an active office (proxy) certificate has a procuration
        // status; the column defaults to 'unknown' for every company, so it alone is not enough.
        query
          .andWhere('company.proxy_status = :proxyStatus', {
            proxyStatus: options.proxyStatus,
          })
          .andWhere(
            (qb) =>
              `EXISTS ${qb
                .subQuery()
                .select('1')
                .from('CertificateOrmEntity', 'cert')
                .where('cert.id = company.certificate_id')
                .andWhere('cert.tenant_id = company.tenant_id')
                .andWhere("cert.purpose = 'proxy'")
                .andWhere("cert.status = 'active'")
                .andWhere('cert.deleted_at IS NULL')
                .getQuery()}`,
          );
      return queryCursorPage(
        query,
        options,
        ['companies', tenantId, environment, options.proxyStatus ?? null],
        (entity) => this.mapper.toDomain(entity),
      );
    });
  }

  constructor(
    @InjectRepository(CompanyOrmEntity)
    private readonly base: Repository<CompanyOrmEntity>,
    @Optional() private readonly transactions?: TypeOrmTransactionContext,
  ) {}

  /** Inside a unit of work the repository joins its transaction. */
  private get repo(): Repository<CompanyOrmEntity> {
    return (
      this.transactions?.getManager()?.getRepository(CompanyOrmEntity) ??
      this.base
    );
  }

  async findByIdAndTenantId(
    id: string,
    tenantId: string,
    environment?: ExecutionEnvironment,
  ): Promise<Company | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const entity = await this.repo.findOne({
        where: {
          id,
          tenantId,
          ...(environment ? { environment } : {}),
          deletedAt: IsNull(),
        },
      });
      return entity ? this.mapper.toDomain(entity) : null;
    });
  }

  async findByTenantId(
    tenantId: string,
    limit = 50,
    cursor?: string,
    environment?: ExecutionEnvironment,
  ): Promise<Company[]> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      let query = this.repo
        .createQueryBuilder('company')
        .where('company.tenant_id = :tenantId', { tenantId })
        .andWhere('company.deleted_at IS NULL')
        .orderBy('company.created_at', 'DESC')
        .addOrderBy('company.id', 'DESC');

      if (environment)
        query.andWhere('company.environment = :environment', { environment });
      if (cursor) {
        const [cursorDate, cursorId] = cursor.split('|');
        query = query.andWhere(
          '(company.created_at < :cursorDate OR (company.created_at = :cursorDate AND company.id < :cursorId))',
          { cursorDate, cursorId },
        );
      }

      const entities = await query.take(limit + 1).getMany();
      return entities.map((e) => this.mapper.toDomain(e));
    });
  }

  async saveWithLimit(
    company: Company,
    maximum: number,
    tenantId: string,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      assertTenantOwnership(tenantId, company.tenantId);
      await this.repo.manager.transaction(async (manager) => {
        await manager.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
          [`fiscal:${company.tenantId}`],
        );
        const repo = manager.getRepository(CompanyOrmEntity);
        const count = await repo.count({
          where: {
            tenantId: company.tenantId,
            environment: 'live',
            deletedAt: IsNull(),
          },
        });
        if (count >= maximum)
          throw new UnprocessableEntityException({
            message: 'Company limit exceeded',
            reason: 'company_limit_exceeded',
          });
        await repo.insert(this.mapper.toPersistence(company));
      });
    });
  }

  async save(company: Company, tenantId: string): Promise<Company> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      await persistTenantEntity(
        this.repo,
        this.mapper.toPersistence(company) as CompanyOrmEntity,
        tenantId,
        ['environment'],
        // The pointer is written only by pointToCertificate/clearCertificate, the series by
        // changeSeriesIfUnused and the proxy status by its own writer: a company loaded before
        // any of them must not put the old values back when it is saved.
        [
          'certificateId',
          'dpsSeries',
          'proxyStatus',
          'proxyCheckedAt',
          'proxyLastError',
        ],
      );
      return company;
    });
  }

  async pointToCertificate(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    certificateId: string,
  ): Promise<boolean> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const company = this.repo.metadata.tablePath;
      const certificates =
        this.repo.manager.getRepository(CertificateOrmEntity).metadata
          .tablePath;
      // The certificate must be active, not deleted and of the same tenant and environment at the
      // moment of the write. FOR SHARE keeps `removeProxy`/`replaceProxy` (FOR UPDATE on the same
      // row) from revoking it between the check and the update: whoever comes second waits, then
      // re-reads the row.
      const [rows] = await this.repo.query<[Array<{ id: string }>, number]>(
        `UPDATE ${company} SET certificate_id = $4, proxy_status = 'unknown', proxy_checked_at = NULL, proxy_last_error = NULL
         WHERE id = $1 AND tenant_id = $2 AND environment = $3
           AND EXISTS (SELECT 1 FROM ${certificates} c WHERE c.id = $4 AND c.tenant_id = $2 AND c.environment = $3 AND c.status = 'active' AND c.deleted_at IS NULL FOR SHARE)
         RETURNING id`,
        [companyId, tenantId, environment, certificateId],
      );
      return rows.length > 0;
    });
  }

  async clearCertificate(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    certificateId: string,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      await this.repo.update(
        { id: companyId, tenantId, environment, certificateId },
        {
          certificateId: null,
          proxyStatus: 'unknown',
          proxyCheckedAt: null,
          proxyLastError: null,
        },
      );
    });
  }

  async recordProxyStatus(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    certificateId: string,
    status: 'ok' | 'problem',
    error?: string | null,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const lastError = status === 'problem' ? (error ?? null) : null;
      await this.repo
        .createQueryBuilder()
        .update()
        .set({
          proxyStatus: status,
          proxyCheckedAt: () => 'now()',
          proxyLastError: lastError,
        })
        .where('id = :companyId AND tenant_id = :tenantId', {
          companyId,
          tenantId,
        })
        .andWhere('environment = :environment', { environment })
        // Only the certificate that signed the note speaks for the company: a note still in flight
        // with a replaced certificate must not mark the company that already moved to the new one.
        .andWhere('certificate_id = :certificateId', { certificateId })
        .andWhere(
          `(proxy_status <> :status
            OR proxy_last_error IS DISTINCT FROM :lastError
            OR proxy_checked_at IS NULL
            OR proxy_checked_at < now() - interval '1 hour')`,
          { status, lastError },
        )
        .execute();
    });
  }

  async findByTaxIdAndTenantId(
    taxId: string,
    tenantId: string,
    environment?: ExecutionEnvironment,
  ): Promise<Company | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const entity = await this.repo.findOne({
        where: {
          taxId,
          tenantId,
          ...(environment ? { environment } : {}),
          deletedAt: IsNull(),
        },
      });
      return entity ? this.mapper.toDomain(entity) : null;
    });
  }

  async existsWithTaxId(
    taxId: string,
    tenantId: string,
    excludeId?: string,
    environment?: ExecutionEnvironment,
  ): Promise<boolean> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const query = this.repo
        .createQueryBuilder('company')
        .select('1')
        .where('company.tax_id = :taxId', { taxId })
        .andWhere('company.tenant_id = :tenantId', { tenantId })
        .andWhere('company.deleted_at IS NULL');

      if (environment)
        query.andWhere('company.environment = :environment', { environment });
      if (excludeId) {
        query.andWhere('company.id != :excludeId', { excludeId });
      }

      const result = await query.getRawOne();
      return result !== undefined;
    });
  }

  async countActiveByTenantId(tenantId: string): Promise<number> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return this.repo.count({
        where: { tenantId, environment: 'live', deletedAt: IsNull() },
      });
    });
  }

  async batchRecomputeStatus(
    companyIds: string[],
    tenantId: string,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      if (companyIds.length === 0) return;
      // Single UPDATE — recompute status for each company based on
      // the certificate the company points to (an office certificate has no company_id).
      // Never touches blocked companies.
      const companyTable = this.repo.metadata.tablePath;
      const certificateTable =
        this.repo.manager.getRepository(CertificateOrmEntity).metadata
          .tablePath;
      await this.repo.query(
        `UPDATE ${companyTable} c
       SET status = CASE
             WHEN EXISTS (
                SELECT 1 FROM ${certificateTable} k
                WHERE k.id = c.certificate_id
                  AND k.status = 'active'
                  AND k.deleted_at IS NULL
                  AND k.valid_until > now())
             THEN 'ready' ELSE 'pending_setup' END,
           updated_at = now()
       WHERE c.id = ANY($1::uuid[]) AND c.tenant_id = $2
         AND c.status <> 'blocked'
         AND c.deleted_at IS NULL
         AND c.status <> CASE
             WHEN EXISTS (
                SELECT 1 FROM ${certificateTable} k
                WHERE k.id = c.certificate_id
                  AND k.status = 'active'
                  AND k.deleted_at IS NULL
                  AND k.valid_until > now())
             THEN 'ready' ELSE 'pending_setup' END`,
        [companyIds, tenantId],
      );
    });
  }

  async findMunicipalityAgreement(
    companyId: string,
    tenantId: string,
  ): Promise<StoredMunicipalityAgreement | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const row = await this.repo.findOne({
        where: { id: companyId, tenantId, deletedAt: IsNull() },
      });
      if (!row?.municipalityAgreement || !row.municipalityAgreementCheckedAt)
        return null;
      return {
        answer: row.municipalityAgreement,
        checkedAt: new Date(row.municipalityAgreementCheckedAt),
      };
    });
  }

  async saveMunicipalityAgreement(
    companyId: string,
    tenantId: string,
    answer: MunicipalityAgreementAnswer,
    checkedAt: Date,
  ): Promise<void> {
    await runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      await this.repo.update(
        { id: companyId, tenantId },
        {
          municipalityAgreement: answer,
          municipalityAgreementCheckedAt: checkedAt,
        },
      );
    });
  }
}
