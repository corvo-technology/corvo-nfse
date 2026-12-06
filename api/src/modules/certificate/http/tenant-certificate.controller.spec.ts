import { Reflector } from '@nestjs/core';
import { CursorPage } from '@/shared/http/pagination';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import { REQUIRED_TENANT_PERMISSION } from '@/modules/auth/require-permission.decorator';
import { ProxyModeDisabledError } from '../domain/proxy-errors';
import type {
  CertificateService,
  ProxyCertificateView,
} from '../application/certificate.service';
import { TenantCertificateController } from './tenant-certificate.controller';

const req = {
  authContext: { activeTenantId: 't1', executionEnvironment: 'live' },
} as unknown as RequestWithAuthContext;
const file = {
  buffer: Buffer.from('p12'),
  originalname: 'a.pfx',
  mimetype: 'application/x-pkcs12',
  size: 3,
};
const view: ProxyCertificateView = {
  id: 'c1',
  purpose: 'proxy',
  status: 'active',
  serialNumber: '01',
  issuer: 'CN=Issuer',
  validFrom: new Date('2026-01-01'),
  validUntil: new Date('2027-01-01'),
  holderName: 'Escritorio Teste',
  holderKind: 'cnpj',
  companiesCount: 2,
  createdAt: new Date('2026-01-01'),
};

function build() {
  const service = {
    uploadProxy: jest.fn().mockResolvedValue(view),
    listProxy: jest
      .fn()
      .mockResolvedValue(
        new CursorPage([view], { limit: 20, hasMore: false, nextCursor: null }),
      ),
    replaceProxy: jest.fn().mockResolvedValue({
      certificate: view,
      movedCompanies: 2,
      holderChanged: true,
    }),
    removeProxy: jest.fn().mockResolvedValue(undefined),
  };
  const controller = new TenantCertificateController(
    service as unknown as CertificateService,
  );
  return { controller, service };
}

describe('TenantCertificateController', () => {
  it('uploads in the caller tenant and environment', async () => {
    const { controller, service } = build();
    const out = await controller.upload(req, file, { password: 'pw' });
    expect(service.uploadProxy).toHaveBeenCalledWith(
      't1',
      'live',
      file.buffer,
      'pw',
    );
    expect(out.data).toMatchObject({ id: 'c1', companiesCount: 2 });
  });

  it('answers 400 without file or password', async () => {
    const { controller, service } = build();
    await expect(
      controller.upload(req, undefined as never, { password: 'pw' }),
    ).rejects.toMatchObject({
      response: { code: 'CERTIFICATE_FILE_REQUIRED' },
    });
    await expect(
      controller.upload(req, file, { password: '' }),
    ).rejects.toMatchObject({
      response: { code: 'CERTIFICATE_PASSWORD_REQUIRED' },
    });
    await expect(
      controller.replace('c1', req, file, { password: '' }),
    ).rejects.toMatchObject({
      response: { code: 'CERTIFICATE_PASSWORD_REQUIRED' },
    });
    expect(service.uploadProxy).not.toHaveBeenCalled();
    expect(service.replaceProxy).not.toHaveBeenCalled();
  });

  it('never shows the holder tax id or the raw subject', async () => {
    const { controller } = build();
    const uploaded = await controller.upload(req, file, { password: 'pw' });
    const listed = await controller.list(req, {} as never);
    const replaced = await controller.replace('c1', req, file, {
      password: 'pw',
    });
    for (const body of [uploaded, listed, replaced]) {
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/holderTaxId|taxId|subject/);
    }
  });

  it('lists, replaces and removes through the service', async () => {
    const { controller, service } = build();
    const page = await controller.list(req, {} as never);
    expect(page.data).toHaveLength(1);
    const replaced = await controller.replace('c1', req, file, {
      password: 'pw',
    });
    expect(replaced.data).toMatchObject({
      movedCompanies: 2,
      holderChanged: true,
    });
    await controller.remove('c1', req);
    expect(service.removeProxy).toHaveBeenCalledWith('c1', 't1', 'live');
  });

  it('passes the mode-off refusal through on every route', async () => {
    const { controller, service } = build();
    for (const name of [
      'uploadProxy',
      'listProxy',
      'replaceProxy',
      'removeProxy',
    ] as const)
      service[name].mockRejectedValue(new ProxyModeDisabledError());
    const expected = { response: { code: 'PROXY_MODE_DISABLED' } };
    await expect(
      controller.upload(req, file, { password: 'pw' }),
    ).rejects.toMatchObject(expected);
    await expect(controller.list(req, {} as never)).rejects.toMatchObject(
      expected,
    );
    await expect(
      controller.replace('c1', req, file, { password: 'pw' }),
    ).rejects.toMatchObject(expected);
    await expect(controller.remove('c1', req)).rejects.toMatchObject(expected);
  });

  it('asks for manage on writes and view on reads', () => {
    const reflector = new Reflector();
    const perm = (name: 'upload' | 'list' | 'replace' | 'remove') =>
      reflector.get(
        REQUIRED_TENANT_PERMISSION,
        TenantCertificateController.prototype[name],
      );
    expect(perm('upload')).toBe('nfse.certificates.manage');
    expect(perm('replace')).toBe('nfse.certificates.manage');
    expect(perm('remove')).toBe('nfse.certificates.manage');
    expect(perm('list')).toBe('nfse.certificates.view');
  });
});
