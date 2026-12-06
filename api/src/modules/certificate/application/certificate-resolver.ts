import { Injectable } from '@nestjs/common';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { requireTenantId } from '@/infra/persistence/typeorm/tenant-scope';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';
import { ICertificateRepository } from '../domain/certificate.repository';
import type { Certificate } from '../domain/certificate';
import {
  ActiveCertificateMissingError,
  CertificateExpiredError,
} from '../domain/errors';
import type {
  CertificateStrategy,
  CertificateUse,
  ResolvedCertificate,
} from '../domain/resolved-certificate';
import { CertificateEncryptor } from '../infra/aes-encryptor';
import { OwnCertificateStrategy } from './own-certificate.strategy';
import { ProxyCertificateStrategy } from './proxy-certificate.strategy';

/**
 * The one place that turns "this company wants to act" into a decrypted certificate. The company
 * points to its certificate (`certificate_id`); the certificate's purpose picks the strategy.
 */
@Injectable()
export class CertificateResolver {
  constructor(
    private readonly companies: ICompanyRepository,
    private readonly certificates: ICertificateRepository,
    private readonly encryptor: CertificateEncryptor,
    private readonly own: OwnCertificateStrategy,
    private readonly proxy: ProxyCertificateStrategy,
  ) {}

  async forCompany(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    use: CertificateUse,
  ): Promise<ResolvedCertificate> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const company = await this.companies.findByIdAndTenantId(
        companyId,
        tenantId,
        environment,
      );
      if (!company?.certificateId) throw new ActiveCertificateMissingError();
      const cert = await this.certificates.findById(
        company.certificateId,
        tenantId,
        environment,
      );
      // A company only ever uses a live certificate of its own tenant and environment, and a
      // company certificate must belong to this very company.
      if (
        !cert ||
        (cert.purpose === 'company' && cert.companyId !== company.id) ||
        cert.tenantId !== tenantId ||
        cert.environment !== environment
      )
        throw new ActiveCertificateMissingError();
      // Already marked expired (by the daily routine or a read): say so, instead of "missing".
      if (cert.status === 'expired')
        throw new CertificateExpiredError(cert.validUntil);
      if (cert.status !== 'active') throw new ActiveCertificateMissingError();
      if (cert.validUntil < new Date())
        throw new CertificateExpiredError(cert.validUntil);
      const secret = await this.open(cert);
      return this.strategyFor(cert).resolve(company, cert, use, secret);
    });
  }

  private strategyFor(cert: Certificate): CertificateStrategy {
    return cert.purpose === 'proxy' ? this.proxy : this.own;
  }

  private async open(
    cert: Certificate,
  ): Promise<{ pfxBuffer: Buffer; password: string }> {
    const clear = await this.encryptor.decrypt(
      cert.encryptedBlob,
      cert.encryptedDek,
      cert.dekIv,
    );
    let bundle: { version?: number; pfx?: string; password?: string };
    try {
      bundle = JSON.parse(clear.toString('utf8')) as typeof bundle;
    } catch {
      throw new Error(
        'Legacy certificate has no stored password; upload it again',
      );
    }
    if (
      bundle.version !== 2 ||
      !bundle.pfx ||
      typeof bundle.password !== 'string'
    )
      throw new Error('Invalid certificate bundle; upload it again');
    return {
      pfxBuffer: Buffer.from(bundle.pfx, 'base64'),
      password: bundle.password,
    };
  }
}
