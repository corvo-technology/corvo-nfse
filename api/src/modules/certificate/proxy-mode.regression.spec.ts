import { ImmediateUnitOfWork } from '@/infra/transactions/unit-of-work.port';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import { ProxyModePolicy } from '@/modules/auth/application/proxy-mode.policy';
import { CertificateService } from './application/certificate.service';
import { Certificate } from './domain/certificate';
import {
  ProxyModeDisabledError,
  ProxyModeUnavailableError,
} from './domain/proxy-errors';

/**
 * Mode 1 (a company with its own certificate, no office mode) behaves exactly as before the
 * office mode existed, even on an installation where the release switch is on.
 */
const tenantId = '00000000-0000-4000-8000-000000000001';
const companyId = 'company-1';
const FUTURE = new Date(Date.now() + 365 * 86_400_000);

function ownCert(): Certificate {
  return Certificate.reconstitute({
    id: 'own-1',
    companyId,
    tenantId,
    environment: 'live',
    purpose: 'company',
    holder: { taxId: '11222333000181', kind: 'cnpj', name: 'Empresa Exemplo' },
    serialNumber: '01',
    issuer: 'CN=Issuer',
    subject: 'CN=Empresa Exemplo:11222333000181',
    fingerprint: 'fp-own',
    validFrom: new Date(Date.now() - 1000),
    validUntil: FUTURE,
    status: 'active',
    encryptedBlob: Buffer.from('b'),
    encryptedDek: Buffer.from('d'),
    dekIv: Buffer.from('i'),
    createdAt: new Date(),
  });
}

function proxyCert(): Certificate {
  return Certificate.reconstitute({
    id: 'proxy-1',
    companyId: null,
    tenantId,
    environment: 'live',
    purpose: 'proxy',
    holder: { taxId: '12345678909', kind: 'cpf', name: 'Contador Exemplo' },
    serialNumber: '02',
    issuer: 'CN=Issuer',
    subject: 'CN=Contador Exemplo:12345678909',
    fingerprint: 'fp-proxy',
    validFrom: new Date(Date.now() - 1000),
    validUntil: FUTURE,
    status: 'active',
    encryptedBlob: Buffer.from('b'),
    encryptedDek: Buffer.from('d'),
    dekIv: Buffer.from('i'),
    createdAt: new Date(),
  });
}

function build(policy: unknown) {
  const company = {
    id: companyId,
    tenantId,
    taxId: '11222333000181',
    environment: 'live' as const,
    certificateId: 'own-1' as string | null,
    pointToCertificate: jest.fn(),
    recomputeStatus: jest.fn(),
  };
  const certs = new Map<string, Certificate>([
    ['own-1', ownCert()],
    ['proxy-1', proxyCert()],
  ]);
  const certRepo = {
    findById: jest.fn((id: string) => Promise.resolve(certs.get(id) ?? null)),
    findActiveByCompanyId: jest.fn().mockResolvedValue(ownCert()),
    listCompaniesUsing: jest.fn().mockResolvedValue([]),
    save: jest.fn((c: Certificate) => Promise.resolve(c)),
  };
  const companyRepo = {
    findByIdAndTenantId: jest.fn().mockResolvedValue(company),
    pointToCertificate: jest.fn().mockResolvedValue(true),
    clearCertificate: jest.fn().mockResolvedValue(undefined),
    save: jest.fn().mockResolvedValue(company),
  };
  const eventBus = { publishBestEffort: jest.fn() };
  const service = new CertificateService(
    certRepo as never,
    companyRepo as never,
    {} as never,
    {} as never,
    { refresh: jest.fn() } as never,
    new FakeAccountAudit(),
    eventBus as never,
    new ImmediateUnitOfWork(),
    policy as never,
  );
  return { service, certRepo, companyRepo, company, eventBus };
}

/** A policy that fails on any call: mode 1 must never reach it. */
const forbiddenPolicy = () => ({
  assertCanEnter: jest.fn(() => {
    throw new Error('mode 1 must not ask the office-mode policy');
  }),
  assertTenantEnabled: jest.fn(() =>
    Promise.reject(new Error('mode 1 must not ask the office-mode policy')),
  ),
});

describe('office mode regression: a workspace in mode 1 behaves as before', () => {
  it('reads, lists and revokes the own certificate without touching the policy', async () => {
    const policy = forbiddenPolicy();
    const { service, certRepo } = build(policy);
    certRepo.findById.mockImplementation(() => Promise.resolve(ownCert()));

    const active = await service.getActive(companyId, tenantId, 'live');
    expect(active.purpose).toBe('company');
    expect(await service.listByCompany(companyId, tenantId, 'live')).toEqual([
      expect.objectContaining({ id: 'own-1', purpose: 'company' }),
    ]);
    await service.revoke('own-1', tenantId, 'live', companyId);

    expect(policy.assertCanEnter).not.toHaveBeenCalled();
    expect(policy.assertTenantEnabled).not.toHaveBeenCalled();
  });

  it('pointing the company to its own certificate or detaching it never asks the policy', async () => {
    const policy = forbiddenPolicy();
    const { service, companyRepo, eventBus } = build(policy);
    await service.assignToCompany(companyId, 'own-1', tenantId, 'live');
    expect(companyRepo.pointToCertificate).toHaveBeenCalledWith(
      companyId,
      tenantId,
      'live',
      'own-1',
    );
    expect(eventBus.publishBestEffort).toHaveBeenCalledTimes(1);
    // Detaching is only for an office certificate: the own one has its removal route (422).
    await expect(
      service.assignToCompany(companyId, null, tenantId, 'live'),
    ).rejects.toMatchObject({
      response: { code: 'CERTIFICATE_DETACH_NOT_ALLOWED' },
    });
    expect(policy.assertCanEnter).not.toHaveBeenCalled();
  });

  it('a company cannot be pointed to the own certificate of another company', async () => {
    const { service, certRepo } = build(forbiddenPolicy());
    certRepo.findById.mockResolvedValue(
      Certificate.reconstitute({
        ...ownCert().toMetadata(),
        id: 'other',
        companyId: 'another-company',
        tenantId,
        encryptedBlob: Buffer.from('b'),
        encryptedDek: Buffer.from('d'),
        dekIv: Buffer.from('i'),
      } as never),
    );
    await expect(
      service.assignToCompany(companyId, 'other', tenantId, 'live'),
    ).rejects.toMatchObject({
      response: { code: 'CERTIFICATE_NOT_IN_TENANT' },
    });
  });

  describe('the real policy', () => {
    const policyWith = (feature: boolean, tenantMode: boolean) =>
      new ProxyModePolicy(
        { get: () => feature } as never,
        {
          getSettings: () => Promise.resolve({ proxyMode: tenantMode }),
        } as never,
      );

    it('with the release switch off, nobody can enter the mode', async () => {
      const { service, companyRepo } = build(policyWith(false, false));
      await expect(
        service.assignToCompany(companyId, 'proxy-1', tenantId, 'live'),
      ).rejects.toBeInstanceOf(ProxyModeUnavailableError);
      await expect(
        service.uploadProxy(tenantId, 'live', Buffer.from('p'), 'pw'),
      ).rejects.toBeInstanceOf(ProxyModeUnavailableError);
      expect(companyRepo.pointToCertificate).not.toHaveBeenCalled();
    });

    it('with the switch on but the workspace in mode 1, an office certificate is refused', async () => {
      const { service, companyRepo } = build(policyWith(true, false));
      await expect(
        service.assignToCompany(companyId, 'proxy-1', tenantId, 'live'),
      ).rejects.toBeInstanceOf(ProxyModeDisabledError);
      await expect(
        service.uploadProxy(tenantId, 'live', Buffer.from('p'), 'pw'),
      ).rejects.toBeInstanceOf(ProxyModeDisabledError);
      expect(companyRepo.pointToCertificate).not.toHaveBeenCalled();
    });

    it('the switch only stops entering: a workspace already in the mode keeps its certificate', async () => {
      const { service, company } = build(policyWith(false, true));
      company.certificateId = 'proxy-1';
      const active = await service.getActive(companyId, tenantId, 'live');
      expect(active.purpose).toBe('proxy');
    });
  });
});
