import { Injectable } from '@nestjs/common';
import { ICompanyCertificateReader } from '../domain/i-company-certificate-reader';
import { ICertificateRepository } from '@/modules/certificate/domain/certificate.repository';

/** A company "has a certificate" when the one it points to is active and not past its validity. */
@Injectable()
export class CompanyCertificateReader implements ICompanyCertificateReader {
  constructor(private readonly certRepo: ICertificateRepository) {}

  async hasActiveCertificate(
    companyId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    tenantId: string,
  ): Promise<boolean> {
    return (
      (
        await this.activeCertificateCounts([companyId], environment, tenantId)
      ).get(companyId) ?? false
    );
  }

  async activeCertificateCounts(
    companyIds: string[],
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    tenantId: string,
  ): Promise<Map<string, boolean>> {
    const result = new Map<string, boolean>();
    for (const id of companyIds) result.set(id, false);
    // One query for the whole page, not one per company.
    const pointed = await this.certRepo.findActivePointedByCompanyIds(
      companyIds,
      tenantId,
      environment,
    );
    const now = new Date();
    for (const { companyId, certificate } of pointed)
      if (certificate.validUntil > now) result.set(companyId, true);
    return result;
  }
}
