import { assertIcpBrasilChain } from './icp-chain';
import { CursorQuery } from '@/shared/http/pagination';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { normalizeTaxID } from '@/shared/tax-id';
import { Injectable } from '@nestjs/common';
import { Certificate, CertificateMetadata } from '../domain/certificate';
import { ICertificateRepository } from '../domain/certificate.repository';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';
import { CertificateParserService } from '../domain/certificate-parser.service';
import {
  ActiveCertificateMissingError,
  CertificateNotFoundError,
  CertificateExpiredError,
  CertificateTaxIdMismatchError,
} from '../domain/errors';
import { MunicipalityAgreementService } from '@/modules/company/application/municipality-agreement.service';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { CertificateEncryptor } from '../infra/aes-encryptor';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { accountNotice } from '@/shared/events/account-notice.events';
import { certificateUploaded } from '@/shared/events/certificate-uploaded.events';

function formatCnpj(taxId: string): string {
  const digits = taxId.replace(/\D/g, '');
  return digits.length === 14
    ? digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
    : taxId;
}

@Injectable()
export class CertificateService {
  async listPage(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    options: CursorQuery,
  ) {
    const company = await this.companyRepo.findByIdAndTenantId(
      companyId,
      tenantId,
      environment,
    );
    if (!company) throw new CertificateNotFoundError(companyId);
    return (
      await this.certRepo.listPage(companyId, tenantId, environment, options)
    ).map((cert) => cert.toMetadata());
  }

  constructor(
    private readonly certRepo: ICertificateRepository,
    private readonly companyRepo: ICompanyRepository,
    private readonly encryptor: CertificateEncryptor,
    private readonly parser: CertificateParserService,
    private readonly municipalityAgreements: MunicipalityAgreementService,
    private readonly audit: AccountAuditRecorder,
    private readonly eventBus: ApplicationEventBus,
    private readonly unitOfWork: UnitOfWorkPort,
  ) {}

  async upload(
    companyId: string,
    tenantId: string,
    p12File: Buffer,
    password: string,
    environment: ExecutionEnvironment = 'test',
  ): Promise<CertificateMetadata> {
    // 3. Verify company exists and belongs to tenant
    const company = await this.companyRepo.findByIdAndTenantId(
      companyId,
      tenantId,
      environment,
    );
    if (!company) {
      throw new CertificateNotFoundError(companyId);
    }

    // 1. Parse P12 using domain service
    const parsed = this.parser.parseP12(p12File, password);

    // 2. Check expiry
    if (parsed.validUntil < new Date()) {
      throw new CertificateExpiredError(parsed.validUntil);
    }

    // Only a certificate from an ICP-Brasil authority can work with the government. Test fixtures
    // are self-signed, so NODE_ENV=test is the only way around this check.
    if (process.env.NODE_ENV !== 'test')
      assertIcpBrasilChain(parsed.p12Buffer, password);

    // 4. Extract CNPJ from certificate subject and compare with company taxId
    const certCNPJ =
      parsed.taxId ?? this.parser.extractCNPJFromSubject(parsed.subject);
    if (certCNPJ && normalizeTaxID(company.taxId) !== certCNPJ) {
      throw new CertificateTaxIdMismatchError(certCNPJ, company.taxId);
    }

    // 5. Encrypt P12
    const { encryptedBlob, encryptedDek, dekIv } = await this.encryptor.encrypt(
      Buffer.from(
        JSON.stringify({
          version: 2,
          pfx: parsed.p12Buffer.toString('base64'),
          password,
        }),
      ),
    );

    const certificate = Certificate.createFromP12(
      parsed,
      encryptedBlob,
      encryptedDek,
      dekIv,
      companyId,
      tenantId,
      environment,
      'company',
    );
    // A company only ever points to a certificate of its own tenant and environment.
    if (
      certificate.tenantId !== company.tenantId ||
      certificate.environment !== company.environment
    )
      throw new CertificateNotFoundError(certificate.id);

    // 6. Revoke the old one, save the new one and repoint the company in ONE transaction: a
    // failure in the middle must never leave the company with no certificate.
    const existingActive = await runWithTenant(tenantId, () =>
      this.unitOfWork.execute(async () => {
        const previous = await this.certRepo.findActiveByCompanyId(
          companyId,
          tenantId,
          environment,
        );
        if (previous) {
          previous.markRevoked();
          previous.markDeleted();
          await this.certRepo.save(previous, tenantId, environment);
        }
        await this.certRepo.save(certificate, tenantId, environment);
        await this.companyRepo.pointToCertificate(
          companyId,
          tenantId,
          environment,
          certificate.id,
        );
        return previous;
      }),
    );

    // Audit after the write; never carries the file or the password.
    await this.recordAudit({
      tenantId,
      environment,
      action: existingActive ? 'certificate.replaced' : 'certificate.uploaded',
      target: {
        type: 'company',
        id: companyId,
        label: formatCnpj(company.taxId),
      },
      metadata: { valid_until: certificate.validUntil.toISOString() },
    });

    // 8. Recompute company status
    const companyForStatus = await this.companyRepo.findByIdAndTenantId(
      companyId,
      tenantId,
      environment,
    );
    if (companyForStatus) {
      companyForStatus.pointToCertificate(certificate.id); // in memory; the row was written above
      companyForStatus.recomputeStatus(true); // just uploaded active cert
      await this.companyRepo.save(companyForStatus, tenantId);
    }

    // Informative only: a failed check must never fail the upload.
    await this.municipalityAgreements
      .refresh(companyId, tenantId, environment)
      .catch(() => undefined);

    // Schedules that paused because of the old certificate pick up the new one.
    this.eventBus.publishBestEffort(
      certificateUploaded(tenantId, companyId, environment),
    );

    return certificate.toMetadata();
  }

  /** Audit is informative: a recorder failure must never fail the action. */
  private async recordAudit(
    input: Parameters<AccountAuditRecorder['record']>[0],
  ): Promise<void> {
    try {
      await this.audit.record(input);
    } catch {
      // record() already logs; nothing to add (and nothing secret to leak).
    }
  }

  async listByCompany(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment = 'test',
  ): Promise<CertificateMetadata[]> {
    const company = await this.companyRepo.findByIdAndTenantId(
      companyId,
      tenantId,
      environment,
    );
    if (!company) {
      throw new CertificateNotFoundError(companyId);
    }

    const certs: Certificate[] = [];
    const active = await this.certRepo.findActiveByCompanyId(
      companyId,
      tenantId,
      environment,
    );
    if (active) certs.push(active);

    return certs.map((c) => c.toMetadata());
  }

  async revoke(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment = 'test',
    companyId?: string,
  ): Promise<void> {
    const cert = await this.certRepo.findById(
      certificateId,
      tenantId,
      environment,
    );
    if (!cert || (companyId && cert.companyId !== companyId)) {
      throw new CertificateNotFoundError(certificateId);
    }

    const company = await this.companyRepo.findByIdAndTenantId(
      cert.companyId,
      tenantId,
      environment,
    );
    if (!company) {
      throw new CertificateNotFoundError(certificateId);
    }

    await runWithTenant(tenantId, () =>
      this.unitOfWork.execute(async () => {
        cert.markRevoked();
        cert.markDeleted();
        await this.certRepo.save(cert, tenantId, environment);
        await this.companyRepo.clearCertificate(
          company.id,
          tenantId,
          environment,
          cert.id,
        );
      }),
    );

    // Recompute company status — cert no longer active
    if (company.certificateId === cert.id) company.pointToCertificate(null);
    company.recomputeStatus(false);
    await this.companyRepo.save(company, tenantId);

    await this.recordAudit({
      tenantId,
      environment,
      action: 'certificate.revoked',
      target: {
        type: 'company',
        id: company.id,
        label: formatCnpj(company.taxId),
      },
    });
  }

  async getActive(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment = 'test',
  ): Promise<Certificate> {
    const company = await this.companyRepo.findByIdAndTenantId(
      companyId,
      tenantId,
      environment,
    );
    if (!company) {
      throw new CertificateNotFoundError(companyId);
    }

    // The company points to the certificate it issues with.
    const cert = company.certificateId
      ? await this.certRepo.findById(
          company.certificateId,
          tenantId,
          environment,
        )
      : null;
    if (!cert || cert.status !== 'active' || cert.companyId !== company.id) {
      throw new ActiveCertificateMissingError();
    }

    if (cert.validUntil < new Date()) {
      cert.markExpired();
      await this.certRepo.save(cert, tenantId, environment);
      // Recompute company status — expired cert
      company.recomputeStatus(false);
      await this.companyRepo.save(company, tenantId);
      // The midnight job only warns about certificates it flips itself; one flipped here is
      // announced here. The listener sends each company's notice once, whoever publishes it.
      if (environment === 'live')
        this.eventBus.publishBestEffort(
          accountNotice(tenantId, {
            kind: 'certificate-expiring',
            companyId,
            companyName: company.tradeName ?? company.legalName,
            stage: 0,
            validUntil: cert.validUntil,
          }),
        );
      throw new CertificateExpiredError(cert.validUntil);
    }

    return cert;
  }
}
