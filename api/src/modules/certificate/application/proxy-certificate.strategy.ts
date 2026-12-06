import { Injectable } from '@nestjs/common';
import type { Company } from '@/modules/company/domain/company';
import type { Certificate } from '../domain/certificate';
import { ProxyCertificateNotAllowedError } from '../domain/proxy-certificate-not-allowed.error';
import {
  PROXY_FORBIDDEN_USES,
  proxyEventAuthor,
  proxyPortalQueryCnpj,
} from '../domain/proxy-assumptions';
import type {
  CertificateStrategy,
  CertificateUse,
  ResolvedCertificate,
} from '../domain/resolved-certificate';

/**
 * An office certificate acting under procuração for many companies. Who signs and which CNPJ is
 * queried come from `proxy-assumptions.ts`; this class decides none of it.
 */
@Injectable()
export class ProxyCertificateStrategy implements CertificateStrategy {
  resolve(
    company: Company,
    cert: Certificate,
    use: CertificateUse,
    secret: { pfxBuffer: Buffer; password: string },
  ): ResolvedCertificate {
    if (PROXY_FORBIDDEN_USES.includes(use))
      throw new ProxyCertificateNotAllowedError(use);
    return {
      certificateId: cert.id,
      pfxBuffer: secret.pfxBuffer,
      password: secret.password,
      source: 'proxy',
      holder: cert.holder,
      eventAuthor: proxyEventAuthor(cert.holder),
      portalQueryCnpj: proxyPortalQueryCnpj(company),
    };
  }
}
