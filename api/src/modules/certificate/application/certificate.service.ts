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
import {
  CertificateDetachNotAllowedError,
  CertificateInUseError,
  CertificateNotInTenantError,
  CertificateNotUsableError,
} from '../domain/proxy-errors';
import { CompanyNotFoundError } from '@/modules/company/domain/errors';
import type { Company } from '@/modules/company/domain/company';
import { CursorPage } from '@/shared/http/pagination';
import { ProxyModePolicy } from '@/modules/auth/application/proxy-mode.policy';
import { MunicipalityAgreementService } from '@/modules/company/application/municipality-agreement.service';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { CertificateEncryptor } from '../infra/aes-encryptor';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { publishCertificateNotice } from './certificate-expiry-notice';
import { certificateUploaded } from '@/shared/events/certificate-uploaded.events';

function formatCnpj(taxId: string): string {
  const digits = taxId.replace(/\D/g, '');
  return digits.length === 14
    ? digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
    : taxId;
}

/** An office certificate as the API shows it: metadata and the holder's name, never the holder's tax id. */
export interface ProxyCertificateView {
  id: string;
  purpose: 'proxy';
  status: CertificateMetadata['status'];
  serialNumber: string;
  issuer: string;
  validFrom: Date;
  validUntil: Date;
  holderName: string;
  holderKind: 'cpf' | 'cnpj' | 'unknown';
  companiesCount: number;
  createdAt: Date;
}

function toProxyView(
  certificate: Certificate,
  companiesCount: number,
): ProxyCertificateView {
  return {
    id: certificate.id,
    purpose: 'proxy',
    status: certificate.status,
    serialNumber: certificate.serialNumber,
    issuer: certificate.issuer,
    validFrom: certificate.validFrom,
    validUntil: certificate.validUntil,
    holderName: certificate.holder.name,
    holderKind: certificate.holder.kind,
    companiesCount,
    createdAt: certificate.createdAt,
  };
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
    // A company on an office certificate shows that certificate (it has no company_id of its own).
    const shared = await this.sharedCertificateOf(company, environment);
    if (shared)
      return new CursorPage([shared.toMetadata()], {
        limit: options.limit ?? 1,
        hasMore: false,
        nextCursor: null,
      });
    return (
      await this.certRepo.listPage(companyId, tenantId, environment, options)
    ).map((cert) => cert.toMetadata());
  }

  /** The office certificate the company points to, when it points to one (and it is not removed). */
  private async sharedCertificateOf(
    company: Company,
    environment: ExecutionEnvironment,
  ): Promise<Certificate | null> {
    if (!company.certificateId) return null;
    const cert = await this.certRepo.findById(
      company.certificateId,
      company.tenantId,
      environment,
    );
    return cert && cert.purpose === 'proxy' && !cert.isDeleted ? cert : null;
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
    private readonly proxyPolicy: ProxyModePolicy,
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
        const pointed = await this.companyRepo.pointToCertificate(
          companyId,
          tenantId,
          environment,
          certificate.id,
        );
        // Rolls the whole upload back: a company never ends with no pointer after a revoked one.
        if (!pointed) throw new CertificateNotUsableError();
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
    const shared = await this.sharedCertificateOf(company, environment);
    if (shared) return [shared.toMetadata()];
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
    if (!cert) throw new CertificateNotFoundError(certificateId);

    // An office certificate is shared: removing it from one company only unlinks that company.
    if (cert.purpose === 'proxy') {
      if (!companyId) throw new CertificateNotFoundError(certificateId);
      await this.unlinkFromCompany(cert, companyId, tenantId, environment);
      return;
    }

    if (companyId && cert.companyId !== companyId) {
      throw new CertificateNotFoundError(certificateId);
    }
    const company = cert.companyId
      ? await this.companyRepo.findByIdAndTenantId(
          cert.companyId,
          tenantId,
          environment,
        )
      : null;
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
    if (
      !cert ||
      cert.status !== 'active' ||
      (cert.purpose === 'company' && cert.companyId !== company.id)
    ) {
      throw new ActiveCertificateMissingError();
    }

    if (cert.validUntil < new Date()) {
      cert.markExpired();
      await this.certRepo.save(cert, tenantId, environment);
      // Recompute company status — expired cert
      company.recomputeStatus(false);
      await this.companyRepo.save(company, tenantId);
      // Who uses the certificate, read once: an office certificate that expired stops every company
      // that points to it, and a live one is announced with the same list.
      const companies =
        cert.purpose === 'proxy' || environment === 'live'
          ? await this.certRepo.listCompaniesUsing(
              cert.id,
              tenantId,
              environment,
            )
          : [];
      if (cert.purpose === 'proxy')
        await this.companyRepo.batchRecomputeStatus(
          companies.map((c) => c.id),
          tenantId,
        );
      // The midnight job only warns about certificates it flips itself; one flipped here is
      // announced here, in the same per-certificate format. The listener sends it once.
      if (environment === 'live' && companies.length > 0)
        publishCertificateNotice(
          this.eventBus,
          tenantId,
          {
            certificateId: cert.id,
            purpose: cert.purpose,
            holderName: cert.holder.name,
            companies,
            validUntil: cert.validUntil,
          },
          0,
        );
      throw new CertificateExpiredError(cert.validUntil);
    }

    return cert;
  }

  // ─── Office (proxy) certificates ─────────────────────────────────────────────

  /** Parses and checks a PKCS#12 file (password, validity, ICP-Brasil chain). Saves and encrypts nothing. */
  private parseProxyFile(p12File: Buffer, password: string) {
    const parsed = this.parser.parseP12(p12File, password);
    if (parsed.validUntil < new Date()) {
      throw new CertificateExpiredError(parsed.validUntil);
    }
    // Same rule as the company upload: only ICP-Brasil works with the government.
    if (process.env.NODE_ENV !== 'test')
      assertIcpBrasilChain(parsed.p12Buffer, password);
    return parsed;
  }

  /** Parses, checks and encrypts a PKCS#12 file. No company is involved: there is no CNPJ to compare. */
  private async prepareProxyFile(
    p12File: Buffer,
    password: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Certificate> {
    const parsed = this.parseProxyFile(p12File, password);
    const { encryptedBlob, encryptedDek, dekIv } = await this.encryptor.encrypt(
      Buffer.from(
        JSON.stringify({
          version: 2,
          pfx: parsed.p12Buffer.toString('base64'),
          password,
        }),
      ),
    );
    return Certificate.createProxy(
      parsed,
      encryptedBlob,
      encryptedDek,
      dekIv,
      tenantId,
      environment,
    );
  }

  /** The office certificate with this id in the tenant and environment; anything else is 404. */
  private async findProxyOrFail(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Certificate> {
    const cert = await this.certRepo.findById(
      certificateId,
      tenantId,
      environment,
    );
    if (!cert || cert.purpose !== 'proxy' || cert.isDeleted)
      throw new CertificateNotFoundError(certificateId);
    return cert;
  }

  async uploadProxy(
    tenantId: string,
    environment: ExecutionEnvironment,
    p12File: Buffer,
    password: string,
  ): Promise<ProxyCertificateView> {
    this.proxyPolicy.assertCanEnter();
    await this.proxyPolicy.assertTenantEnabled(tenantId);
    const certificate = await this.prepareProxyFile(
      p12File,
      password,
      tenantId,
      environment,
    );
    // The repository refuses the same file twice in the tenant (409 CERTIFICATE_ALREADY_EXISTS).
    await runWithTenant(tenantId, () =>
      this.certRepo.save(certificate, tenantId, environment),
    );
    await this.recordAudit({
      tenantId,
      environment,
      action: 'certificate.uploaded',
      target: { type: 'certificate', id: certificate.id },
      metadata: {
        purpose: 'proxy',
        valid_until: certificate.validUntil.toISOString(),
      },
    });
    return toProxyView(certificate, 0);
  }

  async listProxy(
    tenantId: string,
    environment: ExecutionEnvironment,
    options: CursorQuery,
  ): Promise<CursorPage<ProxyCertificateView>> {
    await this.proxyPolicy.assertTenantEnabled(tenantId);
    const page = await this.certRepo.listForTenant(
      tenantId,
      environment,
      { purpose: 'proxy' },
      options,
    );
    return page.map((item) =>
      toProxyView(item.certificate, item.companiesCount),
    );
  }

  /** One office certificate with how many companies issue with it (for a preview before replacing it). */
  async getProxy(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<ProxyCertificateView> {
    await this.proxyPolicy.assertTenantEnabled(tenantId);
    const cert = await this.findProxyOrFail(
      certificateId,
      tenantId,
      environment,
    );
    const using = await this.certRepo.countCompaniesUsing(
      cert.id,
      tenantId,
      environment,
    );
    return toProxyView(cert, using);
  }

  /**
   * What replacing this office certificate with this file would do, saving nothing: the same
   * refusals as `replaceProxy` (wrong password, expired, not ICP-Brasil) and who the new holder is.
   */
  async checkProxyReplacement(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    p12File: Buffer,
    password: string,
  ): Promise<{
    holderName: string;
    holderKind: string;
    validUntil: Date;
    holderChanged: boolean;
  }> {
    await this.proxyPolicy.assertTenantEnabled(tenantId);
    const previous = await this.findProxyOrFail(
      certificateId,
      tenantId,
      environment,
    );
    const parsed = this.parseProxyFile(p12File, password);
    return {
      holderName: parsed.holder.name,
      holderKind: parsed.holder.kind,
      validUntil: parsed.validUntil,
      holderChanged: previous.holder.taxId !== parsed.holder.taxId,
    };
  }

  async replaceProxy(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    p12File: Buffer,
    password: string,
  ): Promise<{
    certificate: ProxyCertificateView;
    movedCompanies: number;
    holderChanged: boolean;
  }> {
    this.proxyPolicy.assertCanEnter();
    await this.proxyPolicy.assertTenantEnabled(tenantId);
    const previous = await this.findProxyOrFail(
      certificateId,
      tenantId,
      environment,
    );
    const next = await this.prepareProxyFile(
      p12File,
      password,
      tenantId,
      environment,
    );
    const holderChanged = previous.holder.taxId !== next.holder.taxId;

    // New certificate, repointed companies and the old one revoked: all or nothing.
    const movedIds = await runWithTenant(tenantId, () =>
      this.unitOfWork.execute(async () => {
        // First lock the old certificate: no company can be pointed to it while it is repointed.
        await this.certRepo.lockForUpdate(previous.id, tenantId, environment);
        await this.certRepo.save(next, tenantId, environment);
        const moved = await this.certRepo.repointCompanies(
          previous.id,
          next.id,
          tenantId,
          environment,
        );
        previous.markRevoked();
        previous.markDeleted();
        await this.certRepo.save(previous, tenantId, environment);
        await this.companyRepo.batchRecomputeStatus(moved, tenantId);
        return moved;
      }),
    );

    // After the commit: audit and events never describe a change that was rolled back.
    await this.recordAudit({
      tenantId,
      environment,
      action: 'certificate.replaced',
      target: { type: 'certificate', id: next.id },
      metadata: {
        purpose: 'proxy',
        valid_until: next.validUntil.toISOString(),
        holder_changed: holderChanged,
      },
    });
    if (movedIds.length > 0)
      await this.recordAudit({
        tenantId,
        environment,
        action: 'company.certificate_changed',
        target: { type: 'certificate', id: next.id },
        metadata: { count: movedIds.length },
      });
    for (const id of movedIds)
      this.eventBus.publishBestEffort(
        certificateUploaded(tenantId, id, environment),
      );

    return {
      certificate: toProxyView(next, movedIds.length),
      movedCompanies: movedIds.length,
      holderChanged,
    };
  }

  async removeProxy(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<void> {
    await this.proxyPolicy.assertTenantEnabled(tenantId);
    const cert = await this.findProxyOrFail(
      certificateId,
      tenantId,
      environment,
    );
    await runWithTenant(tenantId, () =>
      this.unitOfWork.execute(async () => {
        // Locked before counting: a company being pointed to it right now either commits before
        // this count (and is counted) or waits and is refused. None is left on a revoked certificate.
        await this.certRepo.lockForUpdate(cert.id, tenantId, environment);
        const using = await this.certRepo.countCompaniesUsing(
          cert.id,
          tenantId,
          environment,
        );
        if (using > 0) throw new CertificateInUseError(using);
        cert.markRevoked();
        cert.markDeleted();
        await this.certRepo.save(cert, tenantId, environment);
      }),
    );
    await this.recordAudit({
      tenantId,
      environment,
      action: 'certificate.revoked',
      target: { type: 'certificate', id: cert.id },
      metadata: { purpose: 'proxy' },
    });
  }

  /** Detaches one company from an office certificate; the certificate stays for the others. */
  private async unlinkFromCompany(
    cert: Certificate,
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<void> {
    const company = await this.companyRepo.findByIdAndTenantId(
      companyId,
      tenantId,
      environment,
    );
    if (!company || company.certificateId !== cert.id)
      throw new CertificateNotFoundError(cert.id);
    await runWithTenant(tenantId, () =>
      this.companyRepo.clearCertificate(
        company.id,
        tenantId,
        environment,
        cert.id,
      ),
    );
    company.pointToCertificate(null);
    company.recomputeStatus(false);
    await this.companyRepo.save(company, tenantId);
    await this.recordAudit({
      tenantId,
      environment,
      action: 'company.certificate_changed',
      target: {
        type: 'company',
        id: company.id,
        label: formatCnpj(company.taxId),
      },
      metadata: { from: cert.id, to: null },
    });
  }

  /**
   * Points a company to a certificate of its tenant and environment (an office certificate or its
   * own), or detaches it with `null`. The pointer is written only by the repository's own methods.
   */
  /**
   * Checks, before any company is created, that an office certificate can be used by a whole batch:
   * the mode is on, the certificate belongs to this workspace and environment and is still valid.
   * A company's own certificate cannot be shared, so it is refused too.
   */
  /** The office mode is released on this installation and turned on for the workspace; otherwise 422. */
  async assertOfficeModeEnabled(tenantId: string): Promise<void> {
    this.proxyPolicy.assertCanEnter();
    await this.proxyPolicy.assertTenantEnabled(tenantId);
  }

  async assertSharedCertificateUsable(
    certificateId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<void> {
    this.proxyPolicy.assertCanEnter();
    await this.proxyPolicy.assertTenantEnabled(tenantId);
    const cert = await this.certRepo.findById(
      certificateId,
      tenantId,
      environment,
    );
    if (!cert || cert.isDeleted || cert.purpose !== 'proxy')
      throw new CertificateNotInTenantError();
    if (!cert.isValid()) throw new CertificateNotUsableError();
  }

  /**
   * Everything `assignToCompany` would refuse, checked without writing. The HTTP route calls it
   * before it saves the other fields of the company, so a refused certificate leaves nothing
   * half-changed. Rules:
   * - a certificate must be of this tenant and environment, not deleted, valid, and a company
   *   certificate must be this company's own; an office one also needs the mode on;
   * - `null` only detaches an office certificate (the own one has its removal route).
   */
  async assertAssignable(
    companyId: string,
    certificateId: string | null,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<{ company: Company; certificate: Certificate | null }> {
    const company = await this.companyRepo.findByIdAndTenantId(
      companyId,
      tenantId,
      environment,
    );
    if (!company) throw new CompanyNotFoundError(companyId);

    if (certificateId === null) {
      const current = company.certificateId
        ? await this.certRepo.findById(
            company.certificateId,
            tenantId,
            environment,
          )
        : null;
      if (!current || current.purpose !== 'proxy')
        throw new CertificateDetachNotAllowedError();
      return { company, certificate: null };
    }
    // The repository only sees this tenant and environment: another one reads as "not found".
    const cert = await this.certRepo.findById(
      certificateId,
      tenantId,
      environment,
    );
    if (
      !cert ||
      cert.isDeleted ||
      (cert.purpose === 'company' && cert.companyId !== company.id)
    )
      throw new CertificateNotInTenantError();
    if (cert.purpose === 'proxy') {
      this.proxyPolicy.assertCanEnter();
      await this.proxyPolicy.assertTenantEnabled(tenantId);
    }
    if (!cert.isValid()) throw new CertificateNotUsableError();
    return { company, certificate: cert };
  }

  async assignToCompany(
    companyId: string,
    certificateId: string | null,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Company> {
    const { company, certificate: cert } = await this.assertAssignable(
      companyId,
      certificateId,
      tenantId,
      environment,
    );
    const from = company.certificateId;

    if (!cert) {
      if (from)
        await runWithTenant(tenantId, () =>
          this.companyRepo.clearCertificate(
            company.id,
            tenantId,
            environment,
            from,
          ),
        );
      company.pointToCertificate(null);
      company.recomputeStatus(false);
    } else {
      // The write itself re-checks (and locks) the certificate: it may have been revoked since the
      // checks above. Not written means it is no longer active.
      const written = await runWithTenant(tenantId, () =>
        this.companyRepo.pointToCertificate(
          company.id,
          tenantId,
          environment,
          cert.id,
        ),
      );
      if (!written) throw new CertificateNotUsableError();
      company.pointToCertificate(cert.id);
      company.recomputeStatus(true);
    }
    await this.companyRepo.save(company, tenantId);

    await this.recordAudit({
      tenantId,
      environment,
      action: 'company.certificate_changed',
      target: {
        type: 'company',
        id: company.id,
        label: formatCnpj(company.taxId),
      },
      metadata: { from, to: certificateId },
    });
    // The company now issues with a valid certificate: its paused schedules pick it up.
    if (certificateId !== null)
      this.eventBus.publishBestEffort(
        certificateUploaded(tenantId, company.id, environment),
      );
    return company;
  }
}
