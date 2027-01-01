import { DOMAIN_ERRORS } from '@/shared/http/api-error';
import { ImmediateUnitOfWork } from '@/infra/transactions/unit-of-work.port';
import { CertificateService } from './certificate.service';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import { runWithAuditActor } from '@/modules/account-audit/application/audit-actor.context';
import type { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { CertificateEncryptor } from '../infra/aes-encryptor';
import { ICertificateRepository } from '../domain/certificate.repository';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';
import { CertificateParserService } from '../domain/certificate-parser.service';
import {
  ActiveCertificateMissingError,
  CertificateNotFoundError,
  CertificateInvalidError,
  CertificateExpiredError,
  CertificateTaxIdMismatchError,
} from '../domain/errors';

// Helper to create a mock repository
function createMockRepo() {
  return {
    listPage: jest.fn(),
    findById: jest.fn(),
    findByIdAndCompanyId: jest.fn(),
    findActiveByCompanyId: jest.fn(),
    findActivePointedByCompanyIds: jest.fn(),
    listForTenant: jest.fn(),
    lockForUpdate: jest.fn(),
    countCompaniesUsing: jest.fn(),
    listCompaniesUsing: jest.fn(),
    repointCompanies: jest.fn(),
    countCompaniesOnProxyCertificates: jest.fn(),
    findByFingerprint: jest.fn(),
    save: jest.fn(),
    existsActiveForCompany: jest.fn(),
    expireExpiredCertificates: jest.fn(),
    findExpiringSoon: jest.fn(),
    expireAndListAffected: jest.fn(),
    findAffectedByCompany: jest.fn(),
  } as jest.Mocked<ICertificateRepository>;
}

function createMockCompanyRepo() {
  return {
    listPage: jest.fn(),
    findByIdAndTenantId: jest.fn(),
    findByTaxIdAndTenantId: jest.fn(),
    findByTenantId: jest.fn(),
    saveWithLimit: jest.fn(),
    save: jest.fn(),
    pointToCertificate: jest.fn().mockResolvedValue(true),
    clearCertificate: jest.fn(),
    recordProxyStatus: jest.fn(),
    existsWithTaxId: jest.fn(),
    countActiveByTenantId: jest.fn(),
    batchRecomputeStatus: jest.fn(),
    findMunicipalityAgreement: jest.fn(),
    saveMunicipalityAgreement: jest.fn(),
  } as jest.Mocked<ICompanyRepository>;
}

function createMockEncryptor() {
  return {
    encrypt: jest.fn(),
    decrypt: jest.fn(),
  } as unknown as jest.Mocked<CertificateEncryptor>;
}

function createMockParser() {
  return {
    parseP12: jest.fn(),
    extractTaxId: jest.fn(),
    extractCNPJFromSubject: jest.fn(),
  } as unknown as jest.Mocked<CertificateParserService>;
}

describe('CertificateService', () => {
  let service: CertificateService;
  let mockRepo: jest.Mocked<ICertificateRepository>;
  let mockCompanyRepo: jest.Mocked<ICompanyRepository>;
  let mockEncryptor: jest.Mocked<CertificateEncryptor>;
  let mockParser: jest.Mocked<CertificateParserService>;
  let fakeAudit: FakeAccountAudit;
  let eventBus: { publishBestEffort: jest.Mock };
  let policy: { assertCanEnter: jest.Mock; assertTenantEnabled: jest.Mock };

  const tenantId = '00000000-0000-4000-8000-000000000001';
  const companyId = 'company-456';

  const mockCompany = {
    id: companyId,
    tenantId,
    legalName: 'Test Company',
    taxId: '12345678000190',
    environment: 'test' as const,
    certificateId: null as string | null,
    pointToCertificate: jest.fn(),
    status: 'ready' as const,
    fiscalSchemaVersion: 'v2_02',
    createdAt: new Date(),
    updatedAt: new Date(),
    recomputeStatus: jest.fn(),
  };

  beforeEach(() => {
    mockCompany.certificateId = null;
    mockCompany.pointToCertificate.mockClear();
    mockCompany.recomputeStatus.mockClear();
    mockRepo = createMockRepo();
    mockCompanyRepo = createMockCompanyRepo();
    mockEncryptor = createMockEncryptor();
    mockParser = createMockParser();
    fakeAudit = new FakeAccountAudit();
    eventBus = { publishBestEffort: jest.fn() };
    policy = {
      assertCanEnter: jest.fn(),
      assertTenantEnabled: jest.fn().mockResolvedValue(undefined),
    };
    service = new CertificateService(
      mockRepo,
      mockCompanyRepo,
      mockEncryptor,
      mockParser,
      { refresh: jest.fn().mockResolvedValue(null) } as any,
      fakeAudit,
      eventBus as never,
      new ImmediateUnitOfWork(),
      policy as never,
    );
  });

  describe('upload', () => {
    const validParsedP12 = {
      serialNumber: '01',
      issuer: 'CN=Test Issuer',
      subject: 'CN=CNPJ 12345678000190, O=Test Company',
      fingerprint: 'ABC123DEF456',
      validFrom: new Date(),
      validUntil: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // 1 year from now
      p12Buffer: Buffer.from('fake-p12'),
      holder: {
        taxId: '12345678000190',
        kind: 'cnpj' as const,
        name: 'Test Company',
      },
    };

    beforeEach(() => {
      mockParser.parseP12.mockReturnValue(validParsedP12);
      mockParser.extractCNPJFromSubject.mockReturnValue('12345678000190');
    });

    it('announces the new certificate so paused schedules can resume', async () => {
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('b'),
        encryptedDek: Buffer.from('d'),
        dekIv: Buffer.from('i'),
      });
      mockRepo.save.mockImplementation(async (cert) => cert);
      mockCompanyRepo.save.mockImplementation(async (c) => c);

      await service.upload(
        companyId,
        tenantId,
        Buffer.from('p12'),
        'pw',
        'test',
      );

      expect(eventBus.publishBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'certificate.uploaded',
          tenantId,
          companyId,
          environment: 'test',
        }),
      );
    });

    it('publishes the announcement only after the transaction commits', async () => {
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('b'),
        encryptedDek: Buffer.from('d'),
        dekIv: Buffer.from('i'),
      });
      mockRepo.save.mockImplementation(async (cert) => cert);
      mockCompanyRepo.save.mockImplementation(async (c) => c);
      let insideTransaction = false;
      let publishedInside = false;
      eventBus.publishBestEffort.mockImplementation(() => {
        if (insideTransaction) publishedInside = true;
      });
      const transactional = new CertificateService(
        mockRepo,
        mockCompanyRepo,
        mockEncryptor,
        mockParser,
        { refresh: jest.fn().mockResolvedValue(null) } as any,
        fakeAudit,
        eventBus as never,
        {
          afterCommit: (callback: () => void | Promise<void>) =>
            Promise.resolve(callback()),
          execute: async <T>(work: () => Promise<T>) => {
            insideTransaction = true;
            try {
              return await work();
            } finally {
              insideTransaction = false;
            }
          },
        },
        policy as never,
      );

      await transactional.upload(
        companyId,
        tenantId,
        Buffer.from('p12'),
        'pw',
        'test',
      );

      expect(publishedInside).toBe(false);
      expect(eventBus.publishBestEffort).toHaveBeenCalledTimes(1);
    });

    it('publishes nothing when the transaction fails and rolls back', async () => {
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('b'),
        encryptedDek: Buffer.from('d'),
        dekIv: Buffer.from('i'),
      });
      mockRepo.save.mockImplementation(async (cert) => cert);
      mockCompanyRepo.pointToCertificate.mockRejectedValue(new Error('boom'));

      await expect(
        service.upload(companyId, tenantId, Buffer.from('p12'), 'pw', 'test'),
      ).rejects.toThrow('boom');

      expect(eventBus.publishBestEffort).not.toHaveBeenCalled();
    });

    it('parses P12 and uploads valid certificate', async () => {
      const p12Buffer = Buffer.from('fake-p12-file');

      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('encrypted-blob'),
        encryptedDek: Buffer.from('encrypted-dek'),
        dekIv: Buffer.from('dek-iv-12345'),
      });
      mockRepo.save.mockImplementation(async (cert) => cert);

      const result = await service.upload(
        companyId,
        tenantId,
        p12Buffer,
        'password',
      );

      expect(result.companyId).toBe(companyId);
      expect(result.status).toBe('active');
      expect(mockParser.parseP12).toHaveBeenCalledWith(p12Buffer, 'password');
      expect(mockEncryptor.encrypt).toHaveBeenCalled();
      expect(mockRepo.save).toHaveBeenCalled();
    });

    it('rejects certificate with wrong CNPJ', async () => {
      const p12Buffer = Buffer.from('fake-p12-file');
      mockParser.extractCNPJFromSubject.mockReturnValue('99999999000199'); // Different CNPJ

      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);

      await expect(
        service.upload(companyId, tenantId, p12Buffer, 'password'),
      ).rejects.toBeInstanceOf(CertificateTaxIdMismatchError);
    });

    it('tells which CNPJs were compared when they differ', async () => {
      mockParser.extractCNPJFromSubject.mockReturnValue('99999999000199');
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);

      const error = (await service
        .upload(companyId, tenantId, Buffer.from('fake-p12-file'), 'password')
        .catch((e: unknown) => e)) as CertificateTaxIdMismatchError;
      expect(error.safeDetails).toEqual({
        certificateTaxId: '99999999000199',
        companyTaxId: mockCompany.taxId,
      });
    });

    it('prefers the tax id the parser read from the certificate itself', async () => {
      mockParser.parseP12.mockReturnValue({
        serialNumber: 'AB',
        issuer: 'CN=AC',
        subject: 'CN=SOMETHING',
        fingerprint: 'FP',
        validFrom: new Date('2024-01-01'),
        validUntil: new Date('2099-01-01'),
        p12Buffer: Buffer.from('x'),
        taxId: mockCompany.taxId,
        holder: {
          taxId: mockCompany.taxId,
          kind: 'cnpj' as const,
          name: 'SOMETHING',
        },
      });
      mockParser.extractCNPJFromSubject.mockReturnValue('99999999000199');
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('b'),
        encryptedDek: Buffer.from('d'),
        dekIv: Buffer.from('i'),
      });
      mockRepo.save.mockResolvedValue(undefined as any);

      await expect(
        service.upload(companyId, tenantId, Buffer.from('p12'), 'password'),
      ).resolves.toBeDefined();
    });

    it('rejects expired certificate', async () => {
      const p12Buffer = Buffer.from('fake-p12-file');
      mockParser.parseP12.mockReturnValue({
        ...validParsedP12,
        validUntil: new Date(Date.now() - 86400000), // Expired yesterday
      });

      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);

      await expect(
        service.upload(companyId, tenantId, p12Buffer, 'password'),
      ).rejects.toBeInstanceOf(CertificateExpiredError);
    });

    it('throws CertificateInvalidError for bad P12 password', async () => {
      const p12Buffer = Buffer.from('fake-p12-file');
      mockParser.parseP12.mockImplementation(() => {
        throw new CertificateInvalidError('Invalid password');
      });

      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);

      await expect(
        service.upload(companyId, tenantId, p12Buffer, 'wrong-password'),
      ).rejects.toBeInstanceOf(CertificateInvalidError);
    });

    it('throws when company not found', async () => {
      const p12Buffer = Buffer.from('fake-p12-file');
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(null);

      await expect(
        service.upload(companyId, tenantId, p12Buffer, 'password'),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
    });

    it('revokes existing active certificate before uploading new one', async () => {
      const p12Buffer = Buffer.from('fake-p12-file');

      const existingCert = {
        id: 'existing-cert-id',
        companyId,
        status: 'active' as const,
        markRevoked: jest.fn(),
        markDeleted: jest.fn(),
      };

      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(existingCert as any);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('encrypted-blob'),
        encryptedDek: Buffer.from('encrypted-dek'),
        dekIv: Buffer.from('dek-iv-12345'),
      });
      mockRepo.save.mockImplementation(async (cert) => cert);

      await service.upload(companyId, tenantId, p12Buffer, 'password');

      expect(existingCert.markRevoked).toHaveBeenCalled();
      expect(existingCert.markDeleted).toHaveBeenCalled();
    });

    it('saves the certificate for the tenant and environment of the company, as a company certificate with its holder', async () => {
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('b'),
        encryptedDek: Buffer.from('d'),
        dekIv: Buffer.from('i'),
      });
      mockRepo.save.mockImplementation(async (cert) => cert);

      await service.upload(companyId, tenantId, Buffer.from('p12'), 'password');

      const saved = mockRepo.save.mock.calls.at(-1)![0];
      expect(saved).toMatchObject({
        tenantId,
        environment: 'test',
        purpose: 'company',
        holder: validParsedP12.holder,
      });
    });

    it('points the company to the new certificate', async () => {
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('b'),
        encryptedDek: Buffer.from('d'),
        dekIv: Buffer.from('i'),
      });
      mockRepo.save.mockImplementation(async (cert) => cert);

      const result = await service.upload(
        companyId,
        tenantId,
        Buffer.from('p12'),
        'password',
      );

      expect(mockCompany.pointToCertificate).toHaveBeenCalledWith(result.id);
      expect(mockCompanyRepo.save).toHaveBeenCalledWith(mockCompany, tenantId);
    });

    it('replacing revokes the old certificate and repoints the company to the new one', async () => {
      const existing = {
        id: 'old-cert',
        markRevoked: jest.fn(),
        markDeleted: jest.fn(),
      };
      mockCompany.certificateId = 'old-cert';
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(existing as any);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('b'),
        encryptedDek: Buffer.from('d'),
        dekIv: Buffer.from('i'),
      });
      mockRepo.save.mockImplementation(async (cert) => cert);

      const result = await service.upload(
        companyId,
        tenantId,
        Buffer.from('p12'),
        'password',
      );

      expect(existing.markRevoked).toHaveBeenCalled();
      expect(mockCompany.pointToCertificate).toHaveBeenCalledWith(result.id);
      expect(result.id).not.toBe('old-cert');
    });

    it('a live company never gets a certificate of another environment', async () => {
      // The company lookup says "live" while the upload asked for "test": nothing may be saved or pointed.
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue({
        ...mockCompany,
        environment: 'live',
      } as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);
      mockEncryptor.encrypt.mockResolvedValue({
        encryptedBlob: Buffer.from('b'),
        encryptedDek: Buffer.from('d'),
        dekIv: Buffer.from('i'),
      });

      await expect(
        service.upload(
          companyId,
          tenantId,
          Buffer.from('p12'),
          'password',
          'test',
        ),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockCompany.pointToCertificate).not.toHaveBeenCalled();
    });

    describe('audit', () => {
      const arrange = (existing: unknown = null) => {
        mockCompanyRepo.findByIdAndTenantId.mockResolvedValue({
          ...mockCompany,
          environment: 'live',
        } as any);
        mockRepo.findActiveByCompanyId.mockResolvedValue(existing as any);
        mockEncryptor.encrypt.mockResolvedValue({
          encryptedBlob: Buffer.from('b'),
          encryptedDek: Buffer.from('d'),
          dekIv: Buffer.from('i'),
        });
        mockRepo.save.mockImplementation(async (cert) => cert);
      };
      const upload = () =>
        service.upload(
          companyId,
          tenantId,
          Buffer.from('fake-p12'),
          'S3nh@-Secreta-123',
          'live',
        );

      it('records certificate.uploaded with the company as target and no secrets', async () => {
        arrange();
        await upload();
        expect(fakeAudit.events).toHaveLength(1);
        const [event] = fakeAudit.events;
        expect(event).toMatchObject({
          tenantId,
          environment: 'live',
          action: 'certificate.uploaded',
          target: {
            type: 'company',
            id: companyId,
            label: '12.345.678/0001-90',
          },
        });
        expect(event.metadata).toEqual({
          valid_until: validParsedP12.validUntil.toISOString(),
        });
        expect(JSON.stringify(fakeAudit.events)).not.toContain(
          'S3nh@-Secreta-123',
        );
      });

      it('records certificate.replaced when an active one existed', async () => {
        arrange({ markRevoked: jest.fn(), markDeleted: jest.fn() });
        await upload();
        expect(fakeAudit.events.map((e) => e.action)).toEqual([
          'certificate.replaced',
        ]);
      });

      it('records the agent as actor when called inside runWithAuditActor(agent)', async () => {
        arrange();
        await runWithAuditActor({ type: 'agent', id: 'conn-1' }, upload);
        expect(fakeAudit.events[0].actor).toMatchObject({
          type: 'agent',
          id: 'conn-1',
        });
      });

      it('still returns the certificate when the recorder fails', async () => {
        arrange();
        const failing: AccountAuditRecorder = {
          record: jest.fn().mockRejectedValue(new Error('db down')),
        };
        const failingService = new CertificateService(
          mockRepo,
          mockCompanyRepo,
          mockEncryptor,
          mockParser,
          { refresh: jest.fn().mockResolvedValue(null) } as any,
          failing,
          eventBus as never,
          new ImmediateUnitOfWork(),
          policy as never,
        );
        await expect(
          failingService.upload(
            companyId,
            tenantId,
            Buffer.from('fake-p12'),
            'pw',
            'live',
          ),
        ).resolves.toMatchObject({ companyId });
      });
    });
  });

  describe('listByCompany', () => {
    it('lists certificates for a company (metadata only, no blob)', async () => {
      const activeCert = {
        id: 'cert-1',
        companyId,
        serialNumber: '01',
        issuer: 'Test Issuer',
        subject: 'CN=12345678000190',
        fingerprint: 'ABC123',
        validFrom: new Date(),
        validUntil: new Date(Date.now() + 86400000),
        status: 'active' as const,
        createdAt: new Date(),
        toMetadata: jest.fn().mockReturnValue({
          id: 'cert-1',
          companyId,
          serialNumber: '01',
          issuer: 'Test Issuer',
          subject: 'CN=12345678000190',
          fingerprint: 'ABC123',
          validFrom: new Date(),
          validUntil: new Date(Date.now() + 86400000),
          status: 'active' as const,
          createdAt: new Date(),
        }),
      };

      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(activeCert as any);

      const result = await service.listByCompany(companyId, tenantId);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('cert-1');
      expect(activeCert.toMetadata).toHaveBeenCalled();
    });

    it('returns empty array when no certificates exist', async () => {
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findActiveByCompanyId.mockResolvedValue(null);

      const result = await service.listByCompany(companyId, tenantId);

      expect(result).toHaveLength(0);
    });

    it('throws when company not found', async () => {
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(null);

      await expect(
        service.listByCompany(companyId, tenantId),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
    });
  });

  describe('revoke', () => {
    it('soft-deletes certificate on revoke', async () => {
      const cert = {
        id: 'cert-1',
        companyId,
        status: 'active' as const,
        markRevoked: jest.fn(),
        markDeleted: jest.fn(),
      };

      mockRepo.findById.mockResolvedValue(cert as any);
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.save.mockImplementation(async (c) => c);

      await service.revoke('cert-1', tenantId);

      expect(cert.markRevoked).toHaveBeenCalled();
      expect(cert.markDeleted).toHaveBeenCalled();
      expect(mockRepo.save).toHaveBeenCalledWith(cert, tenantId, 'test');
    });

    it('clears the company pointer when the certificate it points to is revoked', async () => {
      const cert = {
        id: 'cert-1',
        companyId,
        markRevoked: jest.fn(),
        markDeleted: jest.fn(),
      };
      mockCompany.certificateId = 'cert-1';
      mockRepo.findById.mockResolvedValue(cert as any);
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.save.mockImplementation(async (c) => c);

      await service.revoke('cert-1', tenantId);

      expect(mockCompany.pointToCertificate).toHaveBeenCalledWith(null);
    });

    it('records certificate.revoked on revoke', async () => {
      const cert = {
        id: 'cert-1',
        companyId,
        markRevoked: jest.fn(),
        markDeleted: jest.fn(),
      };
      mockRepo.findById.mockResolvedValue(cert as any);
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.save.mockImplementation(async (c) => c);

      await service.revoke('cert-1', tenantId, 'live');

      expect(fakeAudit.events).toHaveLength(1);
      expect(fakeAudit.events[0]).toMatchObject({
        tenantId,
        environment: 'live',
        action: 'certificate.revoked',
        target: { type: 'company', id: companyId },
      });
    });

    it('throws when certificate not found', async () => {
      mockRepo.findById.mockResolvedValue(null);

      await expect(
        service.revoke('non-existent', tenantId),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
    });

    it('throws when company does not belong to tenant', async () => {
      mockRepo.findById.mockResolvedValue({
        id: 'cert-1',
        companyId,
        status: 'active' as const,
        markRevoked: jest.fn(),
        markDeleted: jest.fn(),
      } as any);
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(null);

      await expect(
        service.revoke('cert-1', 'wrong-tenant'),
      ).rejects.toBeInstanceOf(CertificateNotFoundError);
    });
  });

  describe('getActive', () => {
    it('returns active certificate', async () => {
      const futureDate = new Date(Date.now() + 86400000);
      const cert = {
        id: 'cert-1',
        companyId,
        validUntil: futureDate,
        status: 'active' as const,
        markExpired: jest.fn(),
      };

      mockCompany.certificateId = 'cert-1';
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findById.mockResolvedValue(cert as any);

      const result = await service.getActive(companyId, tenantId);

      expect(result.id).toBe('cert-1');
    });

    it('a company that points to no certificate is missing one, even if the history has revoked ones', async () => {
      mockCompany.certificateId = null;
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);

      await expect(
        service.getActive(companyId, tenantId),
      ).rejects.toBeInstanceOf(ActiveCertificateMissingError);
      expect(mockRepo.findById).not.toHaveBeenCalled();
    });

    it('a pointer to a revoked certificate counts as missing', async () => {
      mockCompany.certificateId = 'cert-1';
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findById.mockResolvedValue({
        id: 'cert-1',
        status: 'revoked',
        validUntil: new Date(Date.now() + 86400000),
      } as any);

      await expect(
        service.getActive(companyId, tenantId),
      ).rejects.toBeInstanceOf(ActiveCertificateMissingError);
    });

    it('throws when certificate not found', async () => {
      mockCompany.certificateId = 'cert-1';
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findById.mockResolvedValue(null);

      const error = await service
        .getActive(companyId, tenantId)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CertificateNotFoundError);
      expect(error).toBeInstanceOf(ActiveCertificateMissingError);
      expect((error as Error).message).toContain('certificado digital A1');
      expect((error as Error).message).not.toContain(companyId);
      expect(DOMAIN_ERRORS[(error as Error).name]).toMatchObject({
        status: 404,
        code: 'ERROR_CERTIFICATE_NOT_FOUND',
      });
      expect(DOMAIN_ERRORS[(error as Error).name].message).toBe(
        (error as Error).message,
      );
    });

    it('returns active certificate and marks expired if past validUntil', async () => {
      const pastDate = new Date(Date.now() - 86400000);
      const cert = {
        id: 'cert-1',
        companyId,
        validUntil: pastDate,
        status: 'active' as const,
        markExpired: jest.fn(),
      };

      mockCompany.certificateId = 'cert-1';
      mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(mockCompany as any);
      mockRepo.findById.mockResolvedValue(cert as any);
      mockRepo.save.mockImplementation(async (c) => c);
      mockCompanyRepo.save.mockImplementation(async (c) => c);

      await expect(
        service.getActive(companyId, tenantId),
      ).rejects.toBeInstanceOf(CertificateExpiredError);

      expect(cert.markExpired).toHaveBeenCalled();
      expect(mockRepo.save).toHaveBeenCalledWith(cert, tenantId, 'test');
    });

    describe('the "certificate expired" notice', () => {
      const expired = () => ({
        id: 'cert-1',
        companyId,
        validUntil: new Date(Date.now() - 86400000),
        status: 'active' as const,
        purpose: 'company' as const,
        holder: { name: 'Acme Ltda', taxId: null, kind: 'cnpj' as const },
        markExpired: jest.fn(),
      });

      it('goes out when an emission attempt is the one that marks a live certificate expired', async () => {
        mockCompany.certificateId = 'cert-1';
        mockCompanyRepo.findByIdAndTenantId.mockResolvedValue({
          ...mockCompany,
          environment: 'live',
          tradeName: 'Acme',
        } as any);
        mockRepo.findById.mockResolvedValue(expired() as any);
        mockRepo.listCompaniesUsing.mockResolvedValue([
          { id: companyId, name: 'Acme' },
          { id: 'c2', name: 'Beta' },
        ]);

        await expect(
          service.getActive(companyId, tenantId, 'live'),
        ).rejects.toBeInstanceOf(CertificateExpiredError);

        expect(eventBus.publishBestEffort).toHaveBeenCalledTimes(1);
        expect(eventBus.publishBestEffort).toHaveBeenCalledWith(
          expect.objectContaining({
            tenantId,
            notice: expect.objectContaining({
              kind: 'certificate-expiring',
              stage: 0,
              certificateId: 'cert-1',
              purpose: 'company',
              holderName: 'Acme Ltda',
              companies: [
                { id: companyId, name: 'Acme' },
                { id: 'c2', name: 'Beta' },
              ],
            }),
          }),
        );
      });

      it('is not sent for the test environment', async () => {
        mockCompany.certificateId = 'cert-1';
        mockCompanyRepo.findByIdAndTenantId.mockResolvedValue(
          mockCompany as any,
        );
        mockRepo.findById.mockResolvedValue(expired() as any);

        await expect(
          service.getActive(companyId, tenantId, 'test'),
        ).rejects.toBeInstanceOf(CertificateExpiredError);

        expect(eventBus.publishBestEffort).not.toHaveBeenCalled();
      });
    });
  });
});
