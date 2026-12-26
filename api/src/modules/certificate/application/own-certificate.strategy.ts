import { Injectable } from '@nestjs/common';
import type { Company } from '@/modules/company/domain/company';
import type { Certificate } from '../domain/certificate';
import type {
  CertificateStrategy,
  CertificateUse,
  ResolvedCertificate,
} from '../domain/resolved-certificate';

/** The company's own certificate: it signs as the company and queries the portal as itself. */
@Injectable()
export class OwnCertificateStrategy implements CertificateStrategy {
  resolve(
    company: Company,
    cert: Certificate,
    _use: CertificateUse,
    secret: { pfxBuffer: Buffer; password: string },
  ): ResolvedCertificate {
    return {
      certificateId: cert.id,
      pfxBuffer: secret.pfxBuffer,
      password: secret.password,
      source: 'own',
      holder: cert.holder,
      eventAuthor: { cnpj: company.taxId },
    };
  }
}
