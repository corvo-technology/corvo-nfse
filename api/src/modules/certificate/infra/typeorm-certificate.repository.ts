import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { requireTenantId } from '@/infra/persistence/typeorm/tenant-scope';
import { CursorPage, CursorQuery } from '@/shared/http/pagination';
import { queryCursorPage } from '@/shared/http/keyset-pagination';
import { Certificate, type CertificatePurpose } from '../domain/certificate';
import { ProxyCertificateAlreadyExistsError } from '../domain/errors';
import {
  ICertificateRepository,
  type CertificateWithUsage,
  type AffectedCertificate,
  type ExpiringCertificateGroup,
} from '../domain/certificate.repository';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { CertificateMapper } from './certificate.mapper';
import { CertificateOrmEntity } from './certificate.orm-entity';
import { CompanyOrmEntity } from '@/modules/company/infra/company.orm-entity';

@Injectable()
export class TypeOrmCertificateRepository implements ICertificateRepository {
  private readonly mapper = new CertificateMapper();
  constructor(
    @InjectRepository(CertificateOrmEntity)
    private readonly base: Repository<CertificateOrmEntity>,
    @Optional() private readonly transactions?: TypeOrmTransactionContext,
  ) {}

  /** Inside a unit of work the repository joins its transaction. */
  private get repo(): Repository<CertificateOrmEntity> {
    return (
      this.transactions?.getManager()?.getRepository(CertificateOrmEntity) ??
      this.base
    );
  }
  private scoped(tenantId: string, environment?: ExecutionEnvironment) {
    return runWithTenant(tenantId, () => {
      requireTenantId(tenantId);
      // A certificate carries its own tenant and environment; a proxy one has no company.
      const query = this.repo
        .createQueryBuilder('cert')
        .where('cert.tenant_id = :tenantId', { tenantId })
        .andWhere('cert.deleted_at IS NULL');
      if (environment)
        query.andWhere('cert.environment = :environment', { environment });
      return query;
    });
  }
  async listPage(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    options: CursorQuery,
  ): Promise<CursorPage<Certificate>> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return queryCursorPage(
        this.scoped(tenantId, environment).andWhere(
          'cert.company_id = :companyId',
          { companyId },
        ),
        options,
        ['certificates', tenantId, environment, companyId],
        (entity) => this.mapper.toDomain(entity),
      );
    });
  }
  async findById(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Certificate | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const row = await this.scoped(tenantId, environment)
        .andWhere('cert.id = :id', { id })
        .getOne();
      return row ? this.mapper.toDomain(row) : null;
    });
  }
  async findByIdAndCompanyId(
    id: string,
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Certificate | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const row = await this.scoped(tenantId, environment)
        .andWhere('cert.id = :id AND cert.company_id = :companyId', {
          id,
          companyId,
        })
        .getOne();
      return row ? this.mapper.toDomain(row) : null;
    });
  }
  async findActiveByCompanyId(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Certificate | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const row = await this.scoped(tenantId, environment)
        .andWhere("cert.company_id = :companyId AND cert.status = 'active'", {
          companyId,
        })
        .getOne();
      return row ? this.mapper.toDomain(row) : null;
    });
  }
  async findActivePointedByCompanyIds(
    companyIds: string[],
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Array<{ companyId: string; certificate: Certificate }>> {
    if (companyIds.length === 0) return [];
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      // Two queries for the whole list: who points where, then those certificates.
      const pointers = await this.repo.manager
        .getRepository(CompanyOrmEntity)
        .find({
          select: { id: true, certificateId: true },
          where: {
            id: In(companyIds),
            tenantId,
            environment,
            deletedAt: IsNull(),
          },
        });
      const certificateIds = [
        ...new Set(
          pointers.flatMap((p) => (p.certificateId ? [p.certificateId] : [])),
        ),
      ];
      if (certificateIds.length === 0) return [];
      const rows = await this.scoped(tenantId, environment)
        .andWhere(
          "cert.id IN (:...certificateIds) AND cert.status = 'active'",
          {
            certificateIds,
          },
        )
        .getMany();
      const byId = new Map(rows.map((row) => [row.id, row]));
      return pointers.flatMap((pointer) => {
        const row = pointer.certificateId
          ? byId.get(pointer.certificateId)
          : undefined;
        return row
          ? [{ companyId: pointer.id, certificate: this.mapper.toDomain(row) }]
          : [];
      });
    });
  }
  async save(
    certificate: Certificate,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Certificate> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      if (
        certificate.tenantId !== tenantId ||
        certificate.environment !== environment
      )
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Resource not found',
        });
      const row = this.mapper.toPersistence(certificate);
      const {
        id,
        companyId,
        tenantId: _tenantId,
        environment: _environment,
        createdAt: _createdAt,
        ...mutable
      } = row;
      try {
        if (companyId === null) {
          if (certificate.purpose !== 'proxy')
            throw new NotFoundException({
              code: 'RESOURCE_NOT_FOUND',
              message: 'Resource not found',
            });
          const updated = await this.repo
            .createQueryBuilder()
            .update()
            .set(mutable)
            .where({ id, tenantId, environment, companyId: IsNull() })
            .execute();
          if (!updated.affected)
            await this.repo.createQueryBuilder().insert().values(row).execute();
          return certificate;
        }
        const company = await this.repo.manager
          .getRepository(CompanyOrmEntity)
          .findOneBy({ id: companyId, tenantId, environment });
        if (!company || company.deletedAt)
          throw new NotFoundException({
            code: 'RESOURCE_NOT_FOUND',
            message: 'Resource not found',
          });
        const parent = this.repo.manager
          .getRepository(CompanyOrmEntity)
          .createQueryBuilder('company')
          .select('1')
          .where(
            'company.id = company_id AND company.tenant_id = :tenantId AND company.environment = :environment AND company.deleted_at IS NULL',
            { tenantId, environment },
          );
        const updated = await this.repo
          .createQueryBuilder()
          .update()
          .set(mutable)
          .where({ id, companyId })
          .andWhere(`EXISTS (${parent.getQuery()})`)
          .setParameters(parent.getParameters())
          .execute();
        if (!updated.affected) {
          await this.repo
            .createQueryBuilder()
            .insert()
            .values({
              ...row,
              companyId: () =>
                `(SELECT company.id FROM ${this.repo.manager.getRepository(CompanyOrmEntity).metadata.tablePath} company WHERE company.id = :companyId AND company.tenant_id = :tenantId AND company.environment = :environment AND company.deleted_at IS NULL)`,
            })
            .setParameters({ companyId, tenantId, environment })
            .execute();
        }
      } catch (error) {
        const driver = (error as { driverError?: { constraint?: string } })
          .driverError;
        if (
          driver?.constraint ===
          'idx_nfse_certificates_tenant_proxy_fingerprint'
        )
          throw new ProxyCertificateAlreadyExistsError();
        throw error;
      }
      return certificate;
    });
  }
  async listForTenant(
    tenantId: string,
    environment: ExecutionEnvironment,
    filter: { purpose?: CertificatePurpose },
    options: CursorQuery,
  ): Promise<CursorPage<CertificateWithUsage>> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const query = this.scoped(tenantId, environment);
      if (filter.purpose)
        query.andWhere('cert.purpose = :purpose', { purpose: filter.purpose });
      const page = await queryCursorPage(
        query,
        options,
        ['certificates-tenant', tenantId, environment, filter.purpose ?? null],
        (entity) => this.mapper.toDomain(entity),
      );
      const ids = page.data.map((certificate) => certificate.id);
      const counts = new Map<string, number>();
      if (ids.length > 0) {
        const rows = await this.repo.manager
          .getRepository(CompanyOrmEntity)
          .createQueryBuilder('company')
          .select('company.certificate_id', 'certificate_id')
          .addSelect('count(*)::int', 'total')
          .where('company.certificate_id IN (:...ids)', { ids })
          .andWhere('company.tenant_id = :tenantId', { tenantId })
          .andWhere('company.environment = :environment', { environment })
          .andWhere('company.deleted_at IS NULL')
          .groupBy('company.certificate_id')
          .getRawMany<{ certificate_id: string; total: number }>();
        for (const row of rows) counts.set(row.certificate_id, row.total);
      }
      return page.map((certificate) => ({
        certificate,
        companiesCount: counts.get(certificate.id) ?? 0,
      }));
    });
  }
  private companiesUsing(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ) {
    return this.repo.manager
      .getRepository(CompanyOrmEntity)
      .createQueryBuilder('company')
      .where('company.certificate_id = :certificateId', { certificateId })
      .andWhere('company.tenant_id = :tenantId', { tenantId })
      .andWhere('company.environment = :environment', { environment })
      .andWhere('company.deleted_at IS NULL');
  }
  async lockForUpdate(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<boolean> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const rows = await this.repo.query<Array<{ id: string }>>(
        `SELECT id FROM ${this.repo.metadata.tablePath} WHERE id = $1 AND tenant_id = $2 AND environment = $3 FOR UPDATE`,
        [certificateId, tenantId, environment],
      );
      return rows.length > 0;
    });
  }
  async countCompaniesUsing(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<number> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return this.companiesUsing(
        certificateId,
        tenantId,
        environment,
      ).getCount();
    });
  }
  async listCompaniesUsing(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Array<{ id: string; name: string }>> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const rows = await this.companiesUsing(
        certificateId,
        tenantId,
        environment,
      )
        .orderBy('company.legal_name', 'ASC')
        .getMany();
      return rows.map((row) => ({
        id: row.id,
        name: row.tradeName || row.legalName,
      }));
    });
  }
  async repointCompanies(
    fromCertificateId: string,
    toCertificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<string[]> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const company =
        this.repo.manager.getRepository(CompanyOrmEntity).metadata.tablePath;
      const [rows] = await this.repo.query<[Array<{ id: string }>, number]>(
        `UPDATE ${company} SET certificate_id = $2, proxy_status = 'unknown', proxy_checked_at = NULL, proxy_last_error = NULL WHERE certificate_id = $1 AND tenant_id = $3 AND environment = $4 AND deleted_at IS NULL RETURNING id`,
        [fromCertificateId, toCertificateId, tenantId, environment],
      );
      return rows.map((row) => row.id);
    });
  }
  async countCompaniesOnProxyCertificates(
    tenantId: string,
    environment?: ExecutionEnvironment,
  ): Promise<number> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const query = this.repo.manager
        .getRepository(CompanyOrmEntity)
        .createQueryBuilder('company')
        .innerJoin(
          CertificateOrmEntity,
          'cert',
          "cert.id = company.certificate_id AND cert.purpose = 'proxy'",
        )
        .where('company.tenant_id = :tenantId', { tenantId })
        .andWhere('company.deleted_at IS NULL');
      if (environment)
        query.andWhere('company.environment = :environment', { environment });
      return query.getCount();
    });
  }
  async findByFingerprint(
    fingerprint: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    purpose: CertificatePurpose,
  ): Promise<Certificate | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const row = await this.scoped(tenantId, environment)
        .andWhere(
          'cert.fingerprint = :fingerprint AND cert.purpose = :purpose',
          {
            fingerprint,
            purpose,
          },
        )
        .getOne();
      return row ? this.mapper.toDomain(row) : null;
    });
  }
  async existsActiveForCompany(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<boolean> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return this.scoped(tenantId, environment)
        .andWhere("cert.company_id = :companyId AND cert.status = 'active'", {
          companyId,
        })
        .getExists();
    });
  }
  async expireExpiredCertificates(tenantId: string): Promise<string[]> {
    const affected = await this.expireAndListAffected(tenantId);
    return affected.flatMap((cert) => cert.allCompanyIds);
  }

  async expireAndListAffected(
    tenantId: string,
  ): Promise<AffectedCertificate[]> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const cert = this.repo.metadata.tablePath;
      const company =
        this.repo.manager.getRepository(CompanyOrmEntity).metadata.tablePath;
      // Expire the certificates of the tenant, then name the companies pointing to them.
      const rows = await this.repo.query<AffectedRow[]>(
        `WITH expired AS (
           UPDATE ${cert} k SET status = 'expired'
            WHERE k.status = 'active' AND k.deleted_at IS NULL AND k.valid_until <= now() AND k.tenant_id = $1
            RETURNING k.id, k.purpose, k.holder_name, k.valid_until)
         SELECT e.id AS certificate_id, e.purpose, e.holder_name, e.valid_until, c.id AS company_id,
                COALESCE(c.trade_name, c.legal_name) AS company_name, c.environment
           FROM ${company} c JOIN expired e ON e.id = c.certificate_id
          WHERE c.tenant_id = $1 AND c.deleted_at IS NULL
          ORDER BY e.id, company_name`,
        [tenantId],
      );
      const groups = groupRows(rows);
      return groups.map((group) => ({
        ...group.certificate,
        companies: group.rows
          .filter((row) => row.environment === 'live')
          .map((row) => ({ id: row.company_id, name: row.company_name })),
        allCompanyIds: group.rows.map((row) => row.company_id),
      }));
    });
  }

  async findExpiringSoon(
    tenantId: string,
    days: number,
  ): Promise<ExpiringCertificateGroup[]> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const cert = this.repo.metadata.tablePath;
      const company =
        this.repo.manager.getRepository(CompanyOrmEntity).metadata.tablePath;
      const rows = await this.repo.query<AffectedRow[]>(
        `SELECT k.id AS certificate_id, k.purpose, k.holder_name, k.valid_until, c.id AS company_id, COALESCE(c.trade_name, c.legal_name) AS company_name, c.environment FROM ${cert} k JOIN ${company} c ON c.certificate_id = k.id WHERE k.status = 'active' AND k.deleted_at IS NULL AND k.valid_until > now() AND k.valid_until <= now() + make_interval(days => $2) AND c.tenant_id = $1 AND c.deleted_at IS NULL AND c.environment = 'live' ORDER BY k.id, company_name`,
        [tenantId, days],
      );
      return groupRows(rows).map((group) => ({
        ...group.certificate,
        companies: group.rows.map((row) => ({
          id: row.company_id,
          name: row.company_name,
        })),
      }));
    });
  }

  async findAffectedByCompany(
    tenantId: string,
    companyId: string,
  ): Promise<ExpiringCertificateGroup | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const cert = this.repo.metadata.tablePath;
      const company =
        this.repo.manager.getRepository(CompanyOrmEntity).metadata.tablePath;
      const rows = await this.repo.query<AffectedRow[]>(
        `SELECT k.id AS certificate_id, k.purpose, k.holder_name, k.valid_until, c.id AS company_id, COALESCE(c.trade_name, c.legal_name) AS company_name, c.environment
           FROM ${company} p JOIN ${cert} k ON k.id = p.certificate_id
           JOIN ${company} c ON c.certificate_id = k.id
          WHERE p.id = $2 AND p.tenant_id = $1 AND p.deleted_at IS NULL
            AND c.tenant_id = $1 AND c.deleted_at IS NULL AND c.environment = 'live'
          ORDER BY company_name`,
        [tenantId, companyId],
      );
      const [group] = groupRows(rows);
      if (!group) return null;
      return {
        ...group.certificate,
        companies: group.rows.map((row) => ({
          id: row.company_id,
          name: row.company_name,
        })),
      };
    });
  }
}

type AffectedRow = {
  certificate_id: string;
  purpose: CertificatePurpose;
  holder_name: string | null;
  valid_until: Date;
  company_id: string;
  company_name: string;
  environment: string;
};

/** One entry per certificate, keeping the order of the rows. */
function groupRows(rows: AffectedRow[]): Array<{
  certificate: Omit<ExpiringCertificateGroup, 'companies'>;
  rows: AffectedRow[];
}> {
  const groups = new Map<
    string,
    {
      certificate: Omit<ExpiringCertificateGroup, 'companies'>;
      rows: AffectedRow[];
    }
  >();
  for (const row of rows) {
    const group = groups.get(row.certificate_id) ?? {
      certificate: {
        certificateId: row.certificate_id,
        purpose: row.purpose,
        holderName: row.holder_name,
        validUntil: new Date(row.valid_until),
      },
      rows: [],
    };
    group.rows.push(row);
    groups.set(row.certificate_id, group);
  }
  return [...groups.values()];
}
