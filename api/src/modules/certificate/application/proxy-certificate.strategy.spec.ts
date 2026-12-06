import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Certificate } from '../domain/certificate';
import type { CertificateHolder } from '../domain/certificate';
import { Company } from '@/modules/company/domain/company';
import { CertificateInvalidError } from '../domain/errors';
import type { CertificateUse } from '../domain/resolved-certificate';
import { ProxyCertificateNotAllowedError } from '../domain/proxy-errors';
import { OwnCertificateStrategy } from './own-certificate.strategy';
import { ProxyCertificateStrategy } from './proxy-certificate.strategy';

const TENANT = '00000000-0000-4000-8000-000000000001';
const COMPANY_TAX_ID = '11222333000181';
const OFFICE_CNPJ = '99888777000155';
const secret = { pfxBuffer: Buffer.from('pfx'), password: 'segredo' };

const company = () =>
  Company.reconstitute({
    id: 'company-1',
    tenantId: TENANT,
    legalName: 'Empresa Teste',
    taxId: COMPANY_TAX_ID,
    certificateId: 'cert-1',
    fiscalSchemaVersion: 'v2_02',
    dpsSeries: '1',
    proxyStatus: 'unknown' as const,
    proxyCheckedAt: null,
    proxyLastError: null,
    environment: 'live',
    status: 'ready',
    createdAt: new Date(),
    updatedAt: new Date(),
  });

const cert = (holder: CertificateHolder, purpose: 'company' | 'proxy') =>
  Certificate.reconstitute({
    id: 'cert-1',
    companyId: 'company-1',
    tenantId: TENANT,
    environment: 'live',
    purpose,
    holder,
    serialNumber: '01',
    issuer: 'CN=AC',
    subject: 'CN=X',
    fingerprint: 'FP',
    validFrom: new Date(Date.now() - 86_400_000),
    validUntil: new Date(Date.now() + 86_400_000),
    status: 'active',
    encryptedBlob: Buffer.from('b'),
    encryptedDek: Buffer.from('d'),
    dekIv: Buffer.from('i'),
    createdAt: new Date(),
  });

const ecnpj: CertificateHolder = {
  taxId: OFFICE_CNPJ,
  kind: 'cnpj',
  name: 'ESCRITORIO',
};
const ecpf: CertificateHolder = {
  taxId: '52998224725',
  kind: 'cpf',
  name: 'CONTADOR',
};

describe('ProxyCertificateStrategy', () => {
  const strategy = new ProxyCertificateStrategy();
  const resolve = (holder: CertificateHolder, use: CertificateUse) =>
    strategy.resolve(company(), cert(holder, 'proxy'), use, secret);

  it('e-CPF signs events as its cpf', () => {
    expect(resolve(ecpf, 'nfse.cancel').eventAuthor).toEqual({
      cpf: '52998224725',
    });
  });

  it('e-CNPJ signs as the holder, not as the company', () => {
    const resolved = resolve(ecnpj, 'nfse.cancel');
    expect(resolved.eventAuthor).toEqual({ cnpj: OFFICE_CNPJ });
    expect(resolved.source).toBe('proxy');
  });

  it('queries the portal with the company cnpj', () => {
    expect(resolve(ecnpj, 'nfse.distribution').portalQueryCnpj).toBe(
      COMPANY_TAX_ID,
    );
  });

  it.each(['nfe', 'nfce', 'nfe.cadastro'] as const)(
    'refuses %s with PROXY_CERTIFICATE_NOT_ALLOWED',
    (use) => {
      expect(() => resolve(ecnpj, use)).toThrow(
        ProxyCertificateNotAllowedError,
      );
      expect(() => resolve(ecnpj, use)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'PROXY_CERTIFICATE_NOT_ALLOWED',
          }),
        }),
      );
    },
  );

  it.each([
    'nfse.issue',
    'nfse.query',
    'nfse.cancel',
    'nfse.distribution',
    'nfse.municipality',
  ] as const)('allows %s', (use) => {
    expect(() => resolve(ecnpj, use)).not.toThrow();
  });

  it('rejects a holder with no CPF or CNPJ', () => {
    expect(() =>
      resolve({ taxId: null, kind: 'unknown', name: 'X' }, 'nfse.issue'),
    ).toThrow(CertificateInvalidError);
  });

  it('keeps every CPF/CNPJ decision in proxy-assumptions.ts', () => {
    const text = readFileSync(
      join(__dirname, 'proxy-certificate.strategy.ts'),
      'utf8',
    );
    expect(text).not.toMatch(/kind\s*===|\.kind\b|'cpf'|'cnpj'/);
  });
});

describe('OwnCertificateStrategy (regression: mode 1 unchanged)', () => {
  const own = new OwnCertificateStrategy();

  it.each([
    ['cnpj', ecnpj],
    ['cpf', ecpf],
  ] as const)(
    'with an e-%s certificate always signs as the company and has no portal query tax id',
    (_k, holder) => {
      for (const use of [
        'nfse.issue',
        'nfse.distribution',
        'nfe',
        'nfce',
        'nfe.cadastro',
      ] as const) {
        const resolved = own.resolve(
          company(),
          cert(holder, 'company'),
          use,
          secret,
        );
        expect(resolved).toEqual({
          certificateId: 'cert-1',
          pfxBuffer: secret.pfxBuffer,
          password: secret.password,
          source: 'own',
          holder,
          eventAuthor: { cnpj: COMPANY_TAX_ID },
        });
        expect(resolved.portalQueryCnpj).toBeUndefined();
      }
    },
  );
});
