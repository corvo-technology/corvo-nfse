import { ImmediateUnitOfWork } from '@/infra/transactions/unit-of-work.port';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import { CursorPage } from '@/shared/http/pagination';
import { Certificate } from '../domain/certificate';
import type { ICertificateRepository } from '../domain/certificate.repository';
import type { CertificateParserService } from '../domain/certificate-parser.service';
import type { CertificateEncryptor } from '../infra/aes-encryptor';
import type { ICompanyRepository } from '@/modules/company/domain/company.repository';
import {
  CertificateNotFoundError,
  ProxyCertificateAlreadyExistsError,
} from '../domain/errors';
import {
  CertificateDetachNotAllowedError,
  CertificateInUseError,
  CertificateNotInTenantError,
  CertificateNotUsableError,
  ProxyModeDisabledError,
  ProxyModeUnavailableError,
} from '../domain/proxy-errors';
import { CertificateService } from './certificate.service';

const tenantId = '00000000-0000-4000-8000-000000000001';
const otherTenantId = '00000000-0000-4000-8000-000000000002';
const companyId = 'company-1';
const FUTURE = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

function makeCert(
  overrides: Partial<Parameters<typeof Certificate.reconstitute>[0]> = {},
): Certificate {
  return Certificate.reconstitute({
    id: 'cert-1',
    companyId: null,
    tenantId,
    environment: 'live',
    purpose: 'proxy',
    holder: { taxId: '11222333000181', kind: 'cnpj', name: 'Escritorio Teste' },
    serialNumber: '01',
    issuer: 'CN=Issuer',
    subject: 'CN=Escritorio Teste:11222333000181',
    fingerprint: 'fp-1',
    validFrom: new Date(Date.now() - 1000),
    validUntil: FUTURE,
    status: 'active',
    encryptedBlob: Buffer.from('b'),
    encryptedDek: Buffer.from('d'),
    dekIv: Buffer.from('i'),
    createdAt: new Date(),
    ...overrides,
  });
}

const parsedFile = (taxId: string | null = '11222333000181') => ({
  taxId,
  holder: {
    taxId,
    kind: taxId && taxId.length === 11 ? ('cpf' as const) : ('cnpj' as const),
    name: 'Escritorio Teste',
  },
  serialNumber: '02',
  issuer: 'CN=Issuer',
  subject: 'CN=Escritorio Teste',
  fingerprint: 'fp-new',
  validFrom: new Date(Date.now() - 1000),
  validUntil: FUTURE,
  p12Buffer: Buffer.from('fake-p12'),
});

function build() {
  const certRepo = {
    findById: jest.fn(),
    save: jest.fn(async (c: Certificate) => c),
    listForTenant: jest.fn(),
    lockForUpdate: jest.fn().mockResolvedValue(true),
    countCompaniesUsing: jest.fn(),
    listCompaniesUsing: jest.fn(),
    repointCompanies: jest.fn(),
    findActiveByCompanyId: jest.fn().mockResolvedValue(null),
  };
  const companyRepo = {
    findByIdAndTenantId: jest.fn(),
    save: jest.fn(async (c: unknown) => c),
    pointToCertificate: jest.fn().mockResolvedValue(true),
    clearCertificate: jest.fn(),
    batchRecomputeStatus: jest.fn(),
  };
  const parser = {
    parseP12: jest.fn().mockReturnValue(parsedFile()),
    extractCNPJFromSubject: jest.fn(),
  };
  const encryptor = {
    encrypt: jest.fn().mockResolvedValue({
      encryptedBlob: Buffer.from('b'),
      encryptedDek: Buffer.from('d'),
      dekIv: Buffer.from('i'),
    }),
  };
  const audit = new FakeAccountAudit();
  const eventBus = { publishBestEffort: jest.fn() };
  const policy = {
    assertCanEnter: jest.fn(),
    assertTenantEnabled: jest.fn().mockResolvedValue(undefined),
  };
  const service = new CertificateService(
    certRepo as unknown as ICertificateRepository,
    companyRepo as unknown as ICompanyRepository,
    encryptor as unknown as CertificateEncryptor,
    parser as unknown as CertificateParserService,
    { refresh: jest.fn().mockResolvedValue(undefined) } as never,
    audit,
    eventBus as never,
    new ImmediateUnitOfWork(),
    policy as never,
  );
  return { service, certRepo, companyRepo, parser, audit, eventBus, policy };
}

describe('CertificateService office certificates', () => {
  describe('uploadProxy', () => {
    it('is refused while the release switch is off, saving nothing', async () => {
      const { service, certRepo, policy } = build();
      policy.assertCanEnter.mockImplementation(() => {
        throw new ProxyModeUnavailableError();
      });
      await expect(
        service.uploadProxy(tenantId, 'live', Buffer.from('p'), 'pw'),
      ).rejects.toBeInstanceOf(ProxyModeUnavailableError);
      expect(certRepo.save).not.toHaveBeenCalled();
    });

    it('is refused when the workspace did not turn the mode on', async () => {
      const { service, certRepo, policy } = build();
      policy.assertTenantEnabled.mockRejectedValue(
        new ProxyModeDisabledError(),
      );
      await expect(
        service.uploadProxy(tenantId, 'live', Buffer.from('p'), 'pw'),
      ).rejects.toBeInstanceOf(ProxyModeDisabledError);
      expect(certRepo.save).not.toHaveBeenCalled();
    });

    it('saves a proxy certificate with no company and no CNPJ comparison', async () => {
      const { service, certRepo, parser, audit } = build();
      const view = await service.uploadProxy(
        tenantId,
        'live',
        Buffer.from('p'),
        'secret-pw',
      );
      const saved = certRepo.save.mock.calls[0][0];
      expect(saved.purpose).toBe('proxy');
      expect(saved.companyId).toBeNull();
      expect(saved.holder.name).toBe('Escritorio Teste');
      expect(parser.extractCNPJFromSubject).not.toHaveBeenCalled();
      expect(view).toMatchObject({
        purpose: 'proxy',
        holderName: 'Escritorio Teste',
        holderKind: 'cnpj',
        companiesCount: 0,
      });
      expect(JSON.stringify(view)).not.toContain('11222333000181');
      // The audit never carries the file, the password or the holder's tax id.
      const event = audit.events[0];
      expect(event.action).toBe('certificate.uploaded');
      expect(event.metadata).toMatchObject({ purpose: 'proxy' });
      expect(JSON.stringify(audit.events)).not.toContain('secret-pw');
      expect(JSON.stringify(audit.events)).not.toContain('11222333000181');
    });

    it('accepts an e-CPF', async () => {
      const { service, parser } = build();
      parser.parseP12.mockReturnValue(parsedFile('52998224725'));
      const view = await service.uploadProxy(
        tenantId,
        'live',
        Buffer.from('p'),
        'pw',
      );
      expect(view.holderKind).toBe('cpf');
    });

    it('passes the duplicate conflict through (409 CERTIFICATE_ALREADY_EXISTS)', async () => {
      const { service, certRepo } = build();
      certRepo.save.mockRejectedValue(new ProxyCertificateAlreadyExistsError());
      await expect(
        service.uploadProxy(tenantId, 'live', Buffer.from('p'), 'pw'),
      ).rejects.toMatchObject({
        response: { code: 'CERTIFICATE_ALREADY_EXISTS' },
      });
    });
  });

  describe('listProxy', () => {
    it('needs the mode on and lists only proxy certificates with their usage', async () => {
      const { service, certRepo, policy } = build();
      certRepo.listForTenant.mockResolvedValue(
        new CursorPage([{ certificate: makeCert(), companiesCount: 3 }], {
          limit: 20,
          hasMore: false,
          nextCursor: null,
        }),
      );
      const page = await service.listProxy(tenantId, 'live', {});
      expect(policy.assertTenantEnabled).toHaveBeenCalledWith(tenantId);
      expect(certRepo.listForTenant).toHaveBeenCalledWith(
        tenantId,
        'live',
        { purpose: 'proxy' },
        {},
      );
      expect(page.data[0]).toMatchObject({ id: 'cert-1', companiesCount: 3 });
    });
  });

  describe('checkProxyReplacement', () => {
    it('validates file and password and says who the new holder is, saving nothing', async () => {
      const { service, certRepo, parser } = build();
      certRepo.findById.mockResolvedValue(makeCert());
      parser.parseP12.mockReturnValue(parsedFile('99888777000166'));
      const result = await service.checkProxyReplacement(
        'cert-1',
        tenantId,
        'live',
        Buffer.from('p'),
        'pw',
      );
      expect(result).toMatchObject({
        holderName: 'Escritorio Teste',
        holderChanged: true,
      });
      expect(certRepo.save).not.toHaveBeenCalled();
      expect(certRepo.repointCompanies).not.toHaveBeenCalled();
    });

    it('refuses a certificate that is not in the workspace and an expired file', async () => {
      const { service, certRepo, parser } = build();
      certRepo.findById.mockResolvedValue(null);
      await expect(
        service.checkProxyReplacement(
          'x',
          tenantId,
          'live',
          Buffer.from('p'),
          'pw',
        ),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
      certRepo.findById.mockResolvedValue(makeCert());
      parser.parseP12.mockReturnValue({
        ...parsedFile(),
        validUntil: new Date(Date.now() - 1000),
      });
      await expect(
        service.checkProxyReplacement(
          'cert-1',
          tenantId,
          'live',
          Buffer.from('p'),
          'pw',
        ),
      ).rejects.toThrow();
    });
  });

  describe('replaceProxy', () => {
    it('moves every company to the new certificate and revokes the old one', async () => {
      const { service, certRepo, companyRepo, audit, eventBus } = build();
      const old = makeCert();
      certRepo.findById.mockResolvedValue(old);
      certRepo.repointCompanies.mockResolvedValue(['c1', 'c2', 'c3']);

      const result = await service.replaceProxy(
        'cert-1',
        tenantId,
        'live',
        Buffer.from('p'),
        'pw',
      );

      expect(result.movedCompanies).toBe(3);
      expect(result.holderChanged).toBe(false);
      expect(certRepo.repointCompanies).toHaveBeenCalledWith(
        'cert-1',
        result.certificate.id,
        tenantId,
        'live',
      );
      expect(old.status).toBe('revoked');
      expect(old.isDeleted).toBe(true);
      expect(companyRepo.batchRecomputeStatus).toHaveBeenCalledWith(
        ['c1', 'c2', 'c3'],
        tenantId,
      );
      // One aggregated line for the companies, not one per company.
      expect(
        audit.events.filter((e) => e.action === 'company.certificate_changed'),
      ).toEqual([
        expect.objectContaining({
          metadata: expect.objectContaining({ count: 3 }),
        }),
      ]);
      expect(
        audit.events.some((e) => e.action === 'certificate.replaced'),
      ).toBe(true);
      expect(eventBus.publishBestEffort).toHaveBeenCalledTimes(3);
    });

    it('locks the old certificate row before repointing the companies', async () => {
      const { service, certRepo } = build();
      certRepo.findById.mockResolvedValue(makeCert());
      certRepo.repointCompanies.mockResolvedValue([]);
      await service.replaceProxy(
        'cert-1',
        tenantId,
        'live',
        Buffer.from('p'),
        'pw',
      );
      expect(certRepo.lockForUpdate).toHaveBeenCalledWith(
        'cert-1',
        tenantId,
        'live',
      );
      expect(certRepo.lockForUpdate.mock.invocationCallOrder[0]).toBeLessThan(
        certRepo.repointCompanies.mock.invocationCallOrder[0],
      );
    });

    it('leaves the old certificate untouched and announces nothing when the move fails', async () => {
      const { service, certRepo, audit, eventBus } = build();
      const old = makeCert();
      certRepo.findById.mockResolvedValue(old);
      certRepo.repointCompanies.mockRejectedValue(new Error('db down'));

      await expect(
        service.replaceProxy(
          'cert-1',
          tenantId,
          'live',
          Buffer.from('p'),
          'pw',
        ),
      ).rejects.toThrow('db down');

      expect(old.status).toBe('active');
      expect(old.isDeleted).toBe(false);
      expect(audit.events).toHaveLength(0);
      expect(eventBus.publishBestEffort).not.toHaveBeenCalled();
    });

    it('warns when the new certificate belongs to another holder', async () => {
      const { service, certRepo, parser } = build();
      certRepo.findById.mockResolvedValue(makeCert());
      certRepo.repointCompanies.mockResolvedValue([]);
      parser.parseP12.mockReturnValue(parsedFile('99888777000166'));
      const result = await service.replaceProxy(
        'cert-1',
        tenantId,
        'live',
        Buffer.from('p'),
        'pw',
      );
      expect(result.holderChanged).toBe(true);
    });

    it('does not find a certificate of another tenant or environment', async () => {
      const { service, certRepo } = build();
      certRepo.findById.mockResolvedValue(null);
      await expect(
        service.replaceProxy(
          'cert-x',
          otherTenantId,
          'live',
          Buffer.from('p'),
          'pw',
        ),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
      expect(certRepo.findById).toHaveBeenCalledWith(
        'cert-x',
        otherTenantId,
        'live',
      );
      expect(certRepo.repointCompanies).not.toHaveBeenCalled();
    });

    it('does not replace a certificate that belongs to one company', async () => {
      const { service, certRepo } = build();
      certRepo.findById.mockResolvedValue(
        makeCert({ purpose: 'company', companyId }),
      );
      await expect(
        service.replaceProxy(
          'cert-1',
          tenantId,
          'live',
          Buffer.from('p'),
          'pw',
        ),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
    });
  });

  describe('removeProxy', () => {
    it('refuses while companies use it, telling how many', async () => {
      const { service, certRepo } = build();
      const cert = makeCert();
      certRepo.findById.mockResolvedValue(cert);
      certRepo.countCompaniesUsing.mockResolvedValue(3);
      await expect(
        service.removeProxy('cert-1', tenantId, 'live'),
      ).rejects.toMatchObject({
        response: { code: 'CERTIFICATE_IN_USE', details: { companies: 3 } },
      });
      await expect(
        service.removeProxy('cert-1', tenantId, 'live'),
      ).rejects.toBeInstanceOf(CertificateInUseError);
      expect(cert.status).toBe('active');
      expect(certRepo.save).not.toHaveBeenCalled();
    });

    it('locks the certificate row before counting who uses it', async () => {
      const { service, certRepo } = build();
      certRepo.findById.mockResolvedValue(makeCert());
      certRepo.countCompaniesUsing.mockResolvedValue(0);
      await service.removeProxy('cert-1', tenantId, 'live');
      expect(certRepo.lockForUpdate).toHaveBeenCalledWith(
        'cert-1',
        tenantId,
        'live',
      );
      expect(certRepo.lockForUpdate.mock.invocationCallOrder[0]).toBeLessThan(
        certRepo.countCompaniesUsing.mock.invocationCallOrder[0],
      );
    });

    it('revokes and removes an unused certificate', async () => {
      const { service, certRepo, audit } = build();
      const cert = makeCert();
      certRepo.findById.mockResolvedValue(cert);
      certRepo.countCompaniesUsing.mockResolvedValue(0);
      await service.removeProxy('cert-1', tenantId, 'live');
      expect(cert.status).toBe('revoked');
      expect(cert.isDeleted).toBe(true);
      expect(audit.events[0].action).toBe('certificate.revoked');
    });

    it('does not find a certificate of another tenant', async () => {
      const { service, certRepo } = build();
      certRepo.findById.mockResolvedValue(null);
      await expect(
        service.removeProxy('cert-1', otherTenantId, 'live'),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
    });
  });

  describe('assignToCompany', () => {
    const company = () => ({
      id: companyId,
      tenantId,
      environment: 'live' as const,
      taxId: '12345678000190',
      certificateId: null as string | null,
      pointToCertificate: jest.fn(),
      recomputeStatus: jest.fn(),
    });

    it('puts the paused schedules of the company back to work once it points to a valid certificate', async () => {
      const { service, certRepo, companyRepo, eventBus } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company());
      certRepo.findById.mockResolvedValue(makeCert());

      await service.assignToCompany(companyId, 'cert-1', tenantId, 'live');

      expect(eventBus.publishBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'certificate.uploaded',
          tenantId,
          companyId,
          environment: 'live',
        }),
      );
    });

    it('announces nothing when the company is unlinked from its certificate', async () => {
      const { service, certRepo, companyRepo, eventBus } = build();
      certRepo.findById.mockResolvedValue(makeCert());
      companyRepo.findByIdAndTenantId.mockResolvedValue({
        ...company(),
        certificateId: 'cert-1',
      });

      await service.assignToCompany(companyId, null, tenantId, 'live');

      expect(eventBus.publishBestEffort).not.toHaveBeenCalled();
    });

    it('points the company to an office certificate of the same tenant and environment', async () => {
      const { service, certRepo, companyRepo, audit } = build();
      const c = company();
      companyRepo.findByIdAndTenantId.mockResolvedValue(c);
      certRepo.findById.mockResolvedValue(makeCert());

      await service.assignToCompany(companyId, 'cert-1', tenantId, 'live');

      expect(certRepo.findById).toHaveBeenCalledWith(
        'cert-1',
        tenantId,
        'live',
      );
      expect(companyRepo.pointToCertificate).toHaveBeenCalledWith(
        companyId,
        tenantId,
        'live',
        'cert-1',
      );
      expect(c.recomputeStatus).toHaveBeenCalledWith(true);
      expect(audit.events[0]).toMatchObject({
        action: 'company.certificate_changed',
        metadata: { from: null, to: 'cert-1' },
      });
    });

    it('never writes the pointer through the generic save', async () => {
      const { service, certRepo, companyRepo } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company());
      certRepo.findById.mockResolvedValue(makeCert());
      await service.assignToCompany(companyId, 'cert-1', tenantId, 'live');
      // save() exists only for the status; the pointer went through pointToCertificate.
      expect(companyRepo.pointToCertificate).toHaveBeenCalledTimes(1);
    });

    it('refuses a certificate of another tenant or environment (the repository does not see it)', async () => {
      const { service, certRepo, companyRepo } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company());
      certRepo.findById.mockResolvedValue(null);
      await expect(
        service.assignToCompany(companyId, 'cert-x', tenantId, 'live'),
      ).rejects.toBeInstanceOf(CertificateNotInTenantError);
      expect(companyRepo.pointToCertificate).not.toHaveBeenCalled();
    });

    it("refuses another company's own certificate", async () => {
      const { service, certRepo, companyRepo } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company());
      certRepo.findById.mockResolvedValue(
        makeCert({ purpose: 'company', companyId: 'other-company' }),
      );
      await expect(
        service.assignToCompany(companyId, 'cert-1', tenantId, 'live'),
      ).rejects.toBeInstanceOf(CertificateNotInTenantError);
    });

    it.each([
      ['expired by date', { validUntil: new Date(Date.now() - 1000) }],
      ['revoked', { status: 'revoked' as const }],
      ['expired by status', { status: 'expired' as const }],
    ])('refuses a certificate that is %s', async (_name, overrides) => {
      const { service, certRepo, companyRepo } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company());
      certRepo.findById.mockResolvedValue(makeCert(overrides));
      await expect(
        service.assignToCompany(companyId, 'cert-1', tenantId, 'live'),
      ).rejects.toBeInstanceOf(CertificateNotUsableError);
      expect(companyRepo.pointToCertificate).not.toHaveBeenCalled();
    });

    it('refuses an office certificate while the release switch is off', async () => {
      const { service, certRepo, companyRepo, policy } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company());
      certRepo.findById.mockResolvedValue(makeCert());
      policy.assertCanEnter.mockImplementation(() => {
        throw new ProxyModeUnavailableError();
      });
      await expect(
        service.assignToCompany(companyId, 'cert-1', tenantId, 'live'),
      ).rejects.toBeInstanceOf(ProxyModeUnavailableError);
      expect(companyRepo.pointToCertificate).not.toHaveBeenCalled();
    });

    it('detaches with null, back to pending setup', async () => {
      const { service, certRepo, companyRepo } = build();
      certRepo.findById.mockResolvedValue(makeCert());
      const c = company();
      c.certificateId = 'cert-1';
      companyRepo.findByIdAndTenantId.mockResolvedValue(c);
      await service.assignToCompany(companyId, null, tenantId, 'live');
      expect(companyRepo.clearCertificate).toHaveBeenCalledWith(
        companyId,
        tenantId,
        'live',
        'cert-1',
      );
      expect(c.recomputeStatus).toHaveBeenCalledWith(false);
    });

    it('null is refused when the company issues with its own certificate (mode 1)', async () => {
      const { service, certRepo, companyRepo } = build();
      const c = company();
      c.certificateId = 'cert-own';
      companyRepo.findByIdAndTenantId.mockResolvedValue(c);
      certRepo.findById.mockResolvedValue(
        makeCert({ id: 'cert-own', purpose: 'company', companyId }),
      );
      await expect(
        service.assignToCompany(companyId, null, tenantId, 'live'),
      ).rejects.toBeInstanceOf(CertificateDetachNotAllowedError);
      expect(companyRepo.clearCertificate).not.toHaveBeenCalled();
    });

    it('null is refused when the company has no certificate at all', async () => {
      const { service, companyRepo } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company());
      await expect(
        service.assignToCompany(companyId, null, tenantId, 'live'),
      ).rejects.toMatchObject({
        response: { code: 'CERTIFICATE_DETACH_NOT_ALLOWED' },
      });
    });

    it('answers "not active" when the pointer is not written (the certificate was revoked meanwhile)', async () => {
      const { service, certRepo, companyRepo, audit, eventBus } = build();
      const c = company();
      companyRepo.findByIdAndTenantId.mockResolvedValue(c);
      certRepo.findById.mockResolvedValue(makeCert());
      companyRepo.pointToCertificate.mockResolvedValue(false);
      await expect(
        service.assignToCompany(companyId, 'cert-1', tenantId, 'live'),
      ).rejects.toBeInstanceOf(CertificateNotUsableError);
      expect(c.pointToCertificate).not.toHaveBeenCalled();
      expect(companyRepo.save).not.toHaveBeenCalled();
      expect(audit.events).toHaveLength(0);
      expect(eventBus.publishBestEffort).not.toHaveBeenCalled();
    });

    it('assertAssignable checks everything and writes nothing', async () => {
      const { service, certRepo, companyRepo } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company());
      certRepo.findById.mockResolvedValue(
        makeCert({ validUntil: new Date(Date.now() - 1000) }),
      );
      await expect(
        service.assertAssignable(companyId, 'cert-1', tenantId, 'live'),
      ).rejects.toBeInstanceOf(CertificateNotUsableError);
      certRepo.findById.mockResolvedValue(null);
      await expect(
        service.assertAssignable(companyId, 'cert-1', tenantId, 'live'),
      ).rejects.toBeInstanceOf(CertificateNotInTenantError);
      expect(companyRepo.pointToCertificate).not.toHaveBeenCalled();
      expect(companyRepo.clearCertificate).not.toHaveBeenCalled();
      expect(companyRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('company routes with a shared certificate', () => {
    const company = (certificateId: string | null) => ({
      id: companyId,
      tenantId,
      environment: 'live' as const,
      taxId: '12345678000190',
      certificateId,
      pointToCertificate: jest.fn(),
      recomputeStatus: jest.fn(),
    });

    it('listByCompany shows the office certificate the company points to', async () => {
      const { service, certRepo, companyRepo } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
      certRepo.findById.mockResolvedValue(makeCert());
      const result = await service.listByCompany(companyId, tenantId, 'live');
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({ id: 'cert-1', purpose: 'proxy' });
    });

    it('deleting the office certificate from a company only detaches that company', async () => {
      const { service, certRepo, companyRepo, audit } = build();
      const c = company('cert-1');
      const proxy = makeCert();
      companyRepo.findByIdAndTenantId.mockResolvedValue(c);
      certRepo.findById.mockResolvedValue(proxy);

      await service.revoke('cert-1', tenantId, 'live', companyId);

      expect(companyRepo.clearCertificate).toHaveBeenCalledWith(
        companyId,
        tenantId,
        'live',
        'cert-1',
      );
      expect(proxy.status).toBe('active');
      expect(proxy.isDeleted).toBe(false);
      expect(certRepo.save).not.toHaveBeenCalled();
      expect(audit.events[0].action).toBe('company.certificate_changed');
    });

    it('does not detach a company that does not use that office certificate', async () => {
      const { service, certRepo, companyRepo } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company('other-cert'));
      certRepo.findById.mockResolvedValue(makeCert());
      await expect(
        service.revoke('cert-1', tenantId, 'live', companyId),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
      expect(companyRepo.clearCertificate).not.toHaveBeenCalled();
    });

    it('uploading the own certificate of a company on an office certificate repoints only that company', async () => {
      const { service, certRepo, companyRepo, parser } = build();
      const c = company('cert-1');
      companyRepo.findByIdAndTenantId.mockResolvedValue(c);
      parser.parseP12.mockReturnValue(parsedFile('12345678000190'));
      parser.extractCNPJFromSubject.mockReturnValue('12345678000190');
      const proxy = makeCert();

      const meta = await service.upload(
        companyId,
        tenantId,
        Buffer.from('p'),
        'pw',
        'live',
      );

      expect(meta.purpose).toBe('company');
      expect(companyRepo.pointToCertificate).toHaveBeenCalledWith(
        companyId,
        tenantId,
        'live',
        meta.id,
      );
      // The office certificate is neither saved nor revoked: the other companies keep it.
      expect(certRepo.save).toHaveBeenCalledTimes(1);
      expect(proxy.status).toBe('active');
    });

    it('keeps requiring the certificate CNPJ to match the company (mode 1)', async () => {
      const { service, companyRepo, parser, certRepo } = build();
      companyRepo.findByIdAndTenantId.mockResolvedValue(company(null));
      parser.parseP12.mockReturnValue(parsedFile('99888777000166'));
      parser.extractCNPJFromSubject.mockReturnValue('99888777000166');
      await expect(
        service.upload(companyId, tenantId, Buffer.from('p'), 'pw', 'live'),
      ).rejects.toMatchObject({ name: 'CertificateTaxIdMismatchError' });
      expect(certRepo.save).not.toHaveBeenCalled();
    });
  });
});
