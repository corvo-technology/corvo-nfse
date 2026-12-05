import { CursorPage, CursorQuery } from '@/shared/http/pagination';
import { Certificate, type CertificatePurpose } from './certificate';

export abstract class ICertificateRepository {
  abstract listPage(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    options: CursorQuery,
  ): Promise<CursorPage<Certificate>>;
  abstract findById(
    id: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<Certificate | null>;
  abstract findByIdAndCompanyId(
    id: string,
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<Certificate | null>;
  abstract findActiveByCompanyId(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<Certificate | null>;
  /**
   * The active certificate each company points to (`certificate_id`), in one query for many
   * companies. A company that points to none, or to a certificate that is not active, is absent.
   */
  abstract findActivePointedByCompanyIds(
    companyIds: string[],
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<Array<{ companyId: string; certificate: Certificate }>>;
  /** Tenant-wide list (no company needed), each with how many live companies point to it. */
  abstract listForTenant(
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    filter: { purpose?: CertificatePurpose },
    options: CursorQuery,
  ): Promise<CursorPage<CertificateWithUsage>>;
  abstract countCompaniesUsing(
    certificateId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<number>;
  abstract listCompaniesUsing(
    certificateId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<Array<{ id: string; name: string }>>;
  /** Moves every live company of the tenant/environment from one certificate to another, in one UPDATE. Returns their ids. */
  abstract repointCompanies(
    fromCertificateId: string,
    toCertificateId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<string[]>;
  /** Live companies pointing to a proxy certificate; all environments when none is given. */
  abstract countCompaniesOnProxyCertificates(
    tenantId: string,
    environment?: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<number>;
  abstract findByFingerprint(
    fingerprint: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    purpose: CertificatePurpose,
  ): Promise<Certificate | null>;
  abstract save(
    certificate: Certificate,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<Certificate>;
  abstract existsActiveForCompany(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<boolean>;
  /**
   * Mark all expired active certificates as 'expired' and return
   * the company IDs that were affected.
   * Runs as a single UPDATE query (batch, no N+1).
   */
  abstract expireExpiredCertificates(tenantId: string): Promise<string[]>;
  /**
   * Active certificates of live companies that expire within `days` days
   * (and have not expired yet), with the company's display name.
   */
  abstract findExpiringSoon(
    tenantId: string,
    days: number,
  ): Promise<ExpiringCertificate[]>;
}

export type CertificateWithUsage = {
  certificate: Certificate;
  companiesCount: number;
};

export type ExpiringCertificate = {
  companyId: string;
  companyName: string;
  validUntil: Date;
};
