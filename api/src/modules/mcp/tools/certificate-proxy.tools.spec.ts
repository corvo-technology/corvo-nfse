import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { ProxyCertificateView } from '@/modules/certificate/application/certificate.service';
import {
  CertificateNotInTenantError,
  ProxyModeDisabledError,
} from '@/modules/certificate/domain/proxy-errors';
import {
  CertificateExpiredError,
  CertificateNotFoundError,
} from '@/modules/certificate/domain/errors';
import { CursorPage } from '@/shared/http/pagination';
import {
  createCertificateListHandler,
  createCertificateReplaceHandler,
} from './certificate-proxy.tools';

const CPF = '12345678909';
const PASSWORD = 'S3nh@-Secreta-123';
const FILE_B64 = Buffer.from('pfx-bytes-marker').toString('base64');
const ID = '09947127-2702-4f6d-9da8-cb463608d812';
const ctx = {
  tenantId: 'tenant-1',
  activeTenantId: 'tenant-1',
  executionEnvironment: 'live',
} as unknown as AuthContext;

function view(over: Partial<ProxyCertificateView> = {}): ProxyCertificateView {
  return {
    id: ID,
    purpose: 'proxy',
    status: 'active',
    serialNumber: '0A1B2C',
    issuer: 'AC Exemplo',
    validFrom: new Date('2026-01-01T00:00:00Z'),
    validUntil: new Date('2027-01-01T00:00:00Z'),
    holderName: 'Joao Silva',
    holderKind: 'cpf',
    companiesCount: 7,
    createdAt: new Date('2026-01-02T00:00:00Z'),
    ...over,
  };
}

describe('certificate_list', () => {
  // `expired` is computed from the clock: fix it (only Date) so the result does not depend on the real date.
  const fixClock = (iso: string) =>
    jest.useFakeTimers({
      now: new Date(iso),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
  beforeEach(() => fixClock('2026-06-15T12:00:00Z'));
  afterEach(() => {
    jest.useRealTimers();
  });

  it('marks a certificate as expired once the clock is past validUntil', async () => {
    fixClock('2027-01-01T00:00:01Z');
    const listProxy = jest.fn().mockResolvedValue(
      new CursorPage([view()], {
        limit: 50,
        hasMore: false,
        nextCursor: null,
      }),
    );
    const result = await createCertificateListHandler({ listProxy })({}, ctx);
    expect(result.certificates[0]).toMatchObject({
      valid_until: '2027-01-01T00:00:00.000Z',
      status: 'active',
      expired: true,
    });
    const json = JSON.stringify(result);
    expect(json).not.toContain(CPF);
    expect(json).not.toContain('serial');
  });

  it('lists the office certificates with the holder name and how many companies use each, never the tax id', async () => {
    const listProxy = jest.fn().mockResolvedValue(
      new CursorPage([view()], {
        limit: 50,
        hasMore: false,
        nextCursor: null,
      }),
    );
    const result = await createCertificateListHandler({ listProxy })({}, ctx);
    expect(listProxy).toHaveBeenCalledWith('tenant-1', 'live', {
      limit: 50,
      cursor: undefined,
    });
    expect(result).toEqual({
      certificates: [
        {
          id: ID,
          holder_name: 'Joao Silva',
          holder_kind: 'cpf',
          valid_from: '2026-01-01T00:00:00.000Z',
          valid_until: '2027-01-01T00:00:00.000Z',
          status: 'active',
          expired: false,
          companies_count: 7,
        },
      ],
      next_cursor: null,
    });
    const json = JSON.stringify(result);
    expect(json).not.toContain(CPF);
    expect(json).not.toContain('subject');
    expect(json).not.toContain('serial');
  });

  it('hides a tax id that shows up inside the holder name', async () => {
    const listProxy = jest.fn().mockResolvedValue(
      new CursorPage([view({ holderName: `JOAO ${CPF}` })], {
        limit: 50,
        hasMore: false,
        nextCursor: null,
      }),
    );
    const result = await createCertificateListHandler({ listProxy })({}, ctx);
    expect(JSON.stringify(result)).not.toContain(CPF);
  });

  it('explains the disabled office mode', async () => {
    const listProxy = jest.fn().mockRejectedValue(new ProxyModeDisabledError());
    await expect(
      createCertificateListHandler({ listProxy })({}, ctx),
    ).rejects.toThrow(/PROXY_MODE_DISABLED.*workspace_settings_update/);
  });

  it('refuses a limit out of range', async () => {
    const listProxy = jest.fn();
    await expect(
      createCertificateListHandler({ listProxy })({ limit: 500 }, ctx),
    ).rejects.toThrow(/limit/);
  });
});

describe('certificate_replace', () => {
  function setup() {
    const certificates = {
      getProxy: jest.fn().mockResolvedValue(view()),
      checkProxyReplacement: jest.fn().mockResolvedValue({
        holderName: `Novo Titular 12345678909`,
        holderKind: 'cnpj',
        validUntil: new Date('2028-01-01T00:00:00.000Z'),
        holderChanged: true,
      }),
      replaceProxy: jest.fn().mockResolvedValue({
        certificate: view({ id: 'new-id', companiesCount: 7 }),
        movedCompanies: 7,
        holderChanged: false,
      }),
    };
    return {
      certificates,
      handler: createCertificateReplaceHandler(certificates),
    };
  }
  const args = (extra: Record<string, unknown> = {}) => ({
    certificate_id: ID,
    pfx_base64: FILE_B64,
    password: PASSWORD,
    ...extra,
  });

  it('without confirm previews how many companies change and replaces nothing', async () => {
    const { certificates, handler } = setup();
    const result = await handler(args(), ctx);
    expect(result).toMatchObject({
      status: 'preview',
      done: false,
      preview: {
        action: 'certificate_replace',
        companies_that_change: 7,
        certificate: { id: ID, holder_name: 'Joao Silva' },
      },
    });
    expect(certificates.replaceProxy).not.toHaveBeenCalled();
    const json = JSON.stringify(result);
    expect(json).not.toContain(PASSWORD);
    expect(json).not.toContain(FILE_B64);
  });

  it('the preview opens the new file with the password and shows the new holder name and validity, never the tax id', async () => {
    const { certificates, handler } = setup();
    const result = await handler(args(), ctx);
    expect(certificates.checkProxyReplacement).toHaveBeenCalledWith(
      ID,
      'tenant-1',
      'live',
      Buffer.from('pfx-bytes-marker'),
      PASSWORD,
    );
    expect(result).toMatchObject({
      preview: {
        new_certificate: {
          valid_until: '2028-01-01T00:00:00.000Z',
          holder_changed: true,
        },
      },
    });
    expect(JSON.stringify(result)).not.toContain('12345678909');
  });

  it('refuses a wrong file in the preview, before confirm', async () => {
    const { certificates, handler } = setup();
    certificates.checkProxyReplacement.mockRejectedValue(
      new CertificateExpiredError(new Date('2026-01-01T12:00:00Z')),
    );
    await expect(handler(args(), ctx)).rejects.toThrow(/vencido/);
  });

  it('a certificate that is not in this workspace says where to look', async () => {
    const { certificates, handler } = setup();
    certificates.getProxy.mockRejectedValue(new CertificateNotFoundError('x'));
    await expect(handler(args(), ctx)).rejects.toThrow(
      /Certificado de procurador não encontrado neste workspace\/ambiente\. Veja certificate_list\./,
    );
  });

  it('with confirm: true replaces and reports the moved companies', async () => {
    const { certificates, handler } = setup();
    const result = await handler(args({ confirm: true }), ctx);
    expect(certificates.replaceProxy).toHaveBeenCalledWith(
      ID,
      'tenant-1',
      'live',
      Buffer.from('pfx-bytes-marker'),
      PASSWORD,
    );
    expect(result).toMatchObject({
      done: true,
      moved_companies: 7,
      holder_changed: false,
      certificate: { id: 'new-id' },
    });
    expect(JSON.stringify(result)).not.toContain(PASSWORD);
  });

  it('warns when the holder changed', async () => {
    const { certificates, handler } = setup();
    certificates.replaceProxy.mockResolvedValue({
      certificate: view(),
      movedCompanies: 1,
      holderChanged: true,
    });
    await expect(handler(args({ confirm: true }), ctx)).resolves.toMatchObject({
      holder_changed: true,
      message: expect.stringContaining('procurações'),
    });
  });

  it('explains the disabled office mode, in the preview too', async () => {
    const { certificates, handler } = setup();
    certificates.getProxy.mockRejectedValue(new ProxyModeDisabledError());
    await expect(handler(args(), ctx)).rejects.toThrow(/PROXY_MODE_DISABLED/);
  });

  it('shows a certificate of another workspace as not found', async () => {
    const { certificates, handler } = setup();
    certificates.getProxy.mockRejectedValue(new CertificateNotInTenantError());
    await expect(handler(args(), ctx)).rejects.toThrow(
      /CERTIFICATE_NOT_IN_TENANT/,
    );
  });

  it('never echoes the password or the file when the input is wrong', async () => {
    const { handler } = setup();
    const error = await handler(
      { certificate_id: 'x', pfx_base64: FILE_B64, password: PASSWORD },
      ctx,
    ).catch((e: Error) => e);
    expect((error as Error).message).toContain('certificate_id');
    expect((error as Error).message).not.toContain(PASSWORD);
    expect((error as Error).message).not.toContain(FILE_B64);
  });

  it('keeps the certificate errors of the upload (expired file) safe', async () => {
    const { certificates, handler } = setup();
    certificates.replaceProxy.mockRejectedValue(
      new CertificateExpiredError(new Date('2026-01-01T12:00:00Z')),
    );
    await expect(handler(args({ confirm: true }), ctx)).rejects.toThrow(
      /vencido/,
    );
  });
});
