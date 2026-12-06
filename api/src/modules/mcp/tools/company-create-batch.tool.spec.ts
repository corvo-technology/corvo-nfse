import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import {
  BatchTooLargeError,
  COMPANY_BATCH_MAX_ITEMS,
} from '@/modules/company/application/company-batch.service';
import { ProxyModeDisabledError } from '@/modules/certificate/domain/proxy-errors';
import { createCompanyCreateBatchHandler } from './company-create-batch.tool';

const CERT = '33333333-3333-4333-8333-333333333333';
const A = '11222333000181';
const B = '11444777000161';
const ctx = {
  tenantId: 'tenant-1',
  activeTenantId: 'tenant-1',
  authUserId: 'user-1',
  executionEnvironment: 'live',
} as unknown as AuthContext;

function setup() {
  const batch = {
    preview: jest.fn().mockResolvedValue({
      rows: [
        {
          cnpj: A,
          status: 'will_create',
          legalName: 'Empresa Exemplo Ltda',
          regime: 'Simples Nacional',
        },
        { cnpj: B, status: 'exists' },
      ],
      willCreate: 1,
      exists: 1,
      errors: 0,
    }),
    create: jest.fn().mockResolvedValue({
      results: [
        { cnpj: A, status: 'created', companyId: 'c1' },
        { cnpj: B, status: 'error', code: 'CNPJ_INVALID', message: 'x' },
      ],
      created: 1,
      exists: 0,
      errors: 1,
    }),
  };
  const requireCertificateView = jest.fn().mockResolvedValue(undefined);
  const rateLimit = jest.fn().mockResolvedValue(true);
  return {
    batch,
    requireCertificateView,
    rateLimit,
    handler: createCompanyCreateBatchHandler({
      batch,
      requireCertificateView,
      rateLimit,
    }),
  };
}

describe('company_create_batch', () => {
  it('without confirm previews every row and creates nothing', async () => {
    const { batch, handler } = setup();
    const result = await handler(
      { items: [{ cnpj: A }, { cnpj: B }], certificate_id: CERT },
      ctx,
    );
    expect(result).toMatchObject({
      status: 'preview',
      done: false,
      preview: {
        will_create: 1,
        already_registered: 1,
        with_error: 0,
        rows: [
          {
            cnpj: A,
            status: 'will_create',
            legal_name: 'Empresa Exemplo Ltda',
          },
          { cnpj: B, status: 'exists' },
        ],
      },
    });
    expect(batch.create).not.toHaveBeenCalled();
    expect(batch.preview).toHaveBeenCalledWith(
      [{ cnpj: A }, { cnpj: B }],
      CERT,
      'tenant-1',
      'live',
    );
  });

  it('with confirm: true creates through the batch service with the user as author', async () => {
    const { batch, handler } = setup();
    const result = await handler(
      {
        items: [
          { cnpj: A, tax_regime: 'simple_national', simples_rate: '6.54' },
          { cnpj: B, tax_regime: 'mei' },
        ],
        certificate_id: CERT,
        confirm: true,
      },
      ctx,
    );
    expect(batch.create).toHaveBeenCalledWith(
      [
        { cnpj: A, regime: 'Simples Nacional', aliquota: '6.54' },
        { cnpj: B, regime: 'MEI' },
      ],
      CERT,
      'tenant-1',
      'live',
      'user-1',
    );
    expect(result).toMatchObject({
      done: true,
      created: 1,
      errors: 1,
      results: [
        { cnpj: A, status: 'created', company_id: 'c1' },
        { cnpj: B, status: 'error', code: 'CNPJ_INVALID' },
      ],
    });
  });

  it('needs the right to see certificates when a certificate is given', async () => {
    const { handler, requireCertificateView, batch } = setup();
    requireCertificateView.mockRejectedValue(new Error('sem permissão'));
    await expect(
      handler({ items: [{ cnpj: A }], certificate_id: CERT }, ctx),
    ).rejects.toThrow('sem permissão');
    expect(batch.preview).not.toHaveBeenCalled();
    await handler({ items: [{ cnpj: A }] }, ctx);
    expect(requireCertificateView).toHaveBeenCalledTimes(1);
  });

  it('explains the disabled office mode', async () => {
    const { handler, batch } = setup();
    batch.preview.mockRejectedValue(new ProxyModeDisabledError());
    await expect(handler({ items: [{ cnpj: A }] }, ctx)).rejects.toThrow(
      /PROXY_MODE_DISABLED.*workspace_settings_update/,
    );
  });

  it('shows the 100-row limit as its code', async () => {
    const { handler, batch } = setup();
    batch.preview.mockRejectedValue(
      new BatchTooLargeError(COMPANY_BATCH_MAX_ITEMS),
    );
    await expect(handler({ items: [{ cnpj: A }] }, ctx)).rejects.toThrow(
      /BATCH_TOO_LARGE/,
    );
  });

  it('refuses an empty list and an unknown regime', async () => {
    const { handler } = setup();
    await expect(handler({ items: [] }, ctx)).rejects.toThrow(/items/);
    await expect(
      handler({ items: [{ cnpj: A, tax_regime: 'lucro' }] }, ctx),
    ).rejects.toThrow(/tax_regime/);
  });

  it('answers RATE_LIMITED, on preview and on confirm, and looks nothing up', async () => {
    const { batch, rateLimit, handler } = setup();
    rateLimit.mockResolvedValue(false);
    await expect(handler({ items: [{ cnpj: A }] }, ctx)).rejects.toThrow(
      /RATE_LIMITED/,
    );
    await expect(
      handler({ items: [{ cnpj: A }], confirm: true }, ctx),
    ).rejects.toThrow(/RATE_LIMITED/);
    expect(rateLimit).toHaveBeenCalledWith('tenant-1');
    expect(batch.preview).not.toHaveBeenCalled();
    expect(batch.create).not.toHaveBeenCalled();
  });
});
