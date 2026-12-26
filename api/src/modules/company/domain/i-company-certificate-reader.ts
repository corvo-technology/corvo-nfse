export const ICompanyCertificateReader = Symbol('ICompanyCertificateReader');

export interface ICompanyCertificateReader {
  /**
   * Returns true if the given company has at least one active, non-expired certificate.
   */
  hasActiveCertificate(
    companyId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    tenantId: string,
  ): Promise<boolean>;

  /**
   * Returns active certificate status for a list of company IDs.
   * Used for batch loading (no N+1).
   */
  activeCertificateCounts(
    companyIds: string[],
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    tenantId: string,
  ): Promise<Map<string, boolean>>;

  /**
   * The certificate each company issues with, for the companies that have an active, non-expired
   * one (the others are absent). Public data only: never the holder's CPF/CNPJ or the subject.
   */
  activeCertificateSummaries(
    companyIds: string[],
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    tenantId: string,
  ): Promise<Map<string, CompanyCertificateSummary>>;
}

/** What a company shows about the certificate it issues with. `proxy` is an office certificate. */
export interface CompanyCertificateSummary {
  id: string;
  source: 'own' | 'proxy';
  holderName: string;
  validUntil: Date;
}
