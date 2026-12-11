import 'reflect-metadata';
import {
  CertificateNotInTenantError,
  ProxyModeDisabledError,
} from '@/modules/certificate/domain/proxy-errors';
import { createCompanyCreateHandler } from './company-create.tool';

describe('company_create', () => {
  it('maps snake_case MCP input and never accepts a certificate', async () => {
    const create = jest.fn().mockResolvedValue({
      toSnapshot: () => ({
        id: 'company-1',
        legalName: 'Corvo Ltda',
        taxId: '11222333000181',
        status: 'pending_setup',
      }),
    });
    const handler = createCompanyCreateHandler(
      { create } as never,
      {} as never,
    );
    await expect(
      handler(
        {
          legal_name: 'Corvo Ltda',
          tax_id: '11.222.333/0001-81',
          tax_regime: 'simple_national',
          simples_rate: '6.54',
          municipality_code: '3550308',
        },
        {
          tenantId: 'tenant-1',
          userId: 'user-1',
          executionEnvironment: 'test',
        } as never,
      ),
    ).resolves.toMatchObject({
      id: 'company-1',
      tax_id: '11222333000181',
      message: expect.stringContaining('certificate_upload'),
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        legalName: 'Corvo Ltda',
        taxId: '11.222.333/0001-81',
        taxRegime: 'Simples Nacional',
        simplesRate: '6.54',
      }),
      'tenant-1',
      'test',
      'user-1',
    );
  });

  describe('certificate_id (office mode)', () => {
    const CERT = '33333333-3333-4333-8333-333333333333';
    const input = {
      legal_name: 'Corvo Ltda',
      tax_id: '11222333000181',
      tax_regime: 'mei',
      municipality_code: '3550308',
      certificate_id: CERT,
    };
    const ctx = {
      tenantId: 'tenant-1',
      userId: 'user-1',
      executionEnvironment: 'test',
    } as never;
    function setup() {
      const company = {
        id: 'company-1',
        toSnapshot: () => ({
          id: 'company-1',
          legalName: 'Corvo Ltda',
          taxId: '11222333000181',
          status: 'pending_setup',
        }),
      };
      const create = jest.fn().mockResolvedValue(company);
      const certificates = {
        assertSharedCertificateUsable: jest.fn().mockResolvedValue(undefined),
        assignToCompany: jest.fn().mockResolvedValue({
          toSnapshot: () => ({ ...company.toSnapshot(), status: 'ready' }),
        }),
      };
      const requireCertificateView = jest.fn().mockResolvedValue(undefined);
      const handler = createCompanyCreateHandler({ create } as never, {
        certificates,
        requireCertificateView,
      });
      return { create, certificates, requireCertificateView, handler };
    }

    it('creates the company and points it to the office certificate', async () => {
      const { create, certificates, handler } = setup();
      const result = await handler(input, ctx);
      expect(certificates.assertSharedCertificateUsable).toHaveBeenCalledWith(
        CERT,
        'tenant-1',
        'test',
      );
      expect(create).toHaveBeenCalledTimes(1);
      expect(certificates.assignToCompany).toHaveBeenCalledWith(
        'company-1',
        CERT,
        'tenant-1',
        'test',
      );
      expect(result).toMatchObject({
        id: 'company-1',
        status: 'ready',
        certificate_id: CERT,
      });
    });

    it('creates nothing when the certificate is refused (mode off, other workspace)', async () => {
      const { create, certificates, handler } = setup();
      certificates.assertSharedCertificateUsable.mockRejectedValue(
        new ProxyModeDisabledError(),
      );
      await expect(handler(input, ctx)).rejects.toThrow(
        /PROXY_MODE_DISABLED.*workspace_settings_update/,
      );
      expect(create).not.toHaveBeenCalled();
    });

    it('needs the right to see certificates', async () => {
      const { create, requireCertificateView, handler } = setup();
      requireCertificateView.mockRejectedValue(new Error('sem permissão'));
      await expect(handler(input, ctx)).rejects.toThrow('sem permissão');
      expect(create).not.toHaveBeenCalled();
    });

    it('keeps the created company and says how to link it when the link fails', async () => {
      const { certificates, handler } = setup();
      certificates.assignToCompany.mockRejectedValue(
        new CertificateNotInTenantError(),
      );
      await expect(handler(input, ctx)).resolves.toMatchObject({
        id: 'company-1',
        certificate_id: null,
        certificate_error: expect.stringContaining('CERTIFICATE_NOT_IN_TENANT'),
        message: expect.stringContaining('company_update'),
      });
    });

    it('without certificate_id the office dependencies are not touched', async () => {
      const { certificates, requireCertificateView, handler } = setup();
      await handler({ ...input, certificate_id: undefined }, ctx);
      expect(requireCertificateView).not.toHaveBeenCalled();
      expect(certificates.assignToCompany).not.toHaveBeenCalled();
    });
  });
});
