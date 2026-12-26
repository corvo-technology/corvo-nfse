import { CursorPage, CursorQuery } from '@/shared/http/pagination';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { Company, type ProxyStatus } from './company';
import type {
  MunicipalityAgreementAnswer,
  StoredMunicipalityAgreement,
} from './municipality-agreement';

export abstract class ICompanyRepository {
  abstract listPage(
    tenantId: string,
    options: CursorQuery & { proxyStatus?: ProxyStatus },
    environment: ExecutionEnvironment,
  ): Promise<CursorPage<Company>>;
  abstract findByIdAndTenantId(
    id: string,
    tenantId: string,
    environment?: ExecutionEnvironment,
  ): Promise<Company | null>;
  abstract findByTaxIdAndTenantId(
    taxId: string,
    tenantId: string,
    environment?: ExecutionEnvironment,
  ): Promise<Company | null>;
  abstract findByTenantId(
    tenantId: string,
    limit?: number,
    cursor?: string,
    environment?: ExecutionEnvironment,
  ): Promise<Company[]>;
  abstract saveWithLimit(
    company: Company,
    maximum: number,
    tenantId: string,
  ): Promise<void>;
  abstract save(company: Company, tenantId: string): Promise<Company>;
  /**
   * The pointer to the certificate the company issues with. `save` never writes it (a company
   * loaded earlier would put an old value back); these two are the only writers after creation.
   * `pointToCertificate` writes only if the certificate is active, not deleted and of the same
   * tenant and environment right now (locked while it checks); it answers false when it did not write.
   */
  abstract pointToCertificate(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    certificateId: string,
  ): Promise<boolean>;
  /** Clears the pointer only if it still points to `certificateId`. */
  abstract clearCertificate(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    certificateId: string,
  ): Promise<void>;
  /**
   * What the Sefin said about the company's procuração: the only writer of the proxy status (`save`
   * never writes it). Only writes while the company still points to `certificateId` (the one that
   * signed the note). Skips the write when nothing changed and the last check is under an hour old,
   * so a busy company does not write on every note.
   */
  abstract recordProxyStatus(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    certificateId: string,
    status: Exclude<ProxyStatus, 'unknown'>,
    error?: string | null,
  ): Promise<void>;
  abstract existsWithTaxId(
    taxId: string,
    tenantId: string,
    excludeId?: string,
    environment?: ExecutionEnvironment,
  ): Promise<boolean>;
  abstract countActiveByTenantId(tenantId: string): Promise<number>;
  /**
   * Batch recompute company status for the given company IDs.
   * Never touches companies with status='blocked'.
   * Runs as a single UPDATE query (batch, no N+1).
   */
  abstract batchRecomputeStatus(
    companyIds: string[],
    tenantId: string,
  ): Promise<void>;
  abstract findMunicipalityAgreement(
    companyId: string,
    tenantId: string,
  ): Promise<StoredMunicipalityAgreement | null>;
  abstract saveMunicipalityAgreement(
    companyId: string,
    tenantId: string,
    answer: MunicipalityAgreementAnswer,
    checkedAt: Date,
  ): Promise<void>;
}
