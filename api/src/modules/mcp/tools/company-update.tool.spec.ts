import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import {
  CertificateDetachNotAllowedError,
  ProxyModeDisabledError,
} from '@/modules/certificate/domain/proxy-errors';
import { createCompanyUpdateHandler } from './company-update.tool';

const ctx = {
  activeTenantId: 'tenant-1',
  authUserId: 'user-1',
  executionEnvironment: 'test',
} as unknown as AuthContext;
const companyId = '09947127-2702-4f6d-9da8-cb463608d812';

describe('company_update tool', () => {
  const update = jest.fn();
  beforeEach(() => {
    jest.resetAllMocks();
    update.mockResolvedValue({
      toSnapshot: () => ({
        id: companyId,
        legalName: 'Corvo',
        tradeName: 'Novo',
        taxId: '11222333000181',
        municipalityCode: '3550308',
        defaultServiceCode: '010101',
        addressCity: 'São Paulo',
      }),
    });
  });

  it('updates only the safe fields sent', async () => {
    await expect(
      createCompanyUpdateHandler({ update } as never, {} as never)(
        {
          company_id: companyId,
          trade_name: 'Novo',
          default_service_code: '010101',
          address: { city: 'São Paulo' },
          tax_id: '99999999999999',
          tax_regime: 'mei',
        },
        ctx,
      ),
    ).resolves.toMatchObject({
      id: companyId,
      trade_name: 'Novo',
      tax_id: '11222333000181',
    });
    expect(update).toHaveBeenCalledWith(
      companyId,
      {
        tradeName: 'Novo',
        defaultServiceCode: '010101',
        address: { city: 'São Paulo' },
      },
      'tenant-1',
      'test',
      'user-1',
    );
  });

  it('refuses an empty update and bad codes', async () => {
    const handler = createCompanyUpdateHandler(
      { update } as never,
      {} as never,
    );
    await expect(
      handler({ company_id: companyId, tax_id: '1' }, ctx),
    ).rejects.toThrow(/at least one/);
    await expect(
      handler({ company_id: companyId, municipality_code: '12' }, ctx),
    ).rejects.toThrow(/municipality_code/);
    expect(update).not.toHaveBeenCalled();
  });

  it('propagates company not found', async () => {
    update.mockRejectedValue(new Error('Company not found'));
    await expect(
      createCompanyUpdateHandler({ update } as never, {} as never)(
        { company_id: companyId, trade_name: 'x' },
        ctx,
      ),
    ).rejects.toThrow('Company not found');
  });

  describe('certificate_id and dps_series (office mode)', () => {
    const CERT = '33333333-3333-4333-8333-333333333333';
    function setup() {
      const snapshot = () => ({
        id: companyId,
        legalName: 'Corvo',
        taxId: '11222333000181',
        certificateId: CERT,
        dpsSeries: '2',
      });
      const findById = jest.fn().mockResolvedValue({ toSnapshot: snapshot });
      const certificates = {
        assertAssignable: jest.fn().mockResolvedValue({}),
        assignToCompany: jest.fn().mockResolvedValue({ toSnapshot: snapshot }),
      };
      const dpsSequences = {
        current: jest.fn().mockResolvedValue({ series: '1', lastNumber: 0 }),
        changeSeriesIfUnused: jest.fn().mockResolvedValue('changed'),
      };
      const requireCertificateView = jest.fn().mockResolvedValue(undefined);
      const handler = createCompanyUpdateHandler(
        { update, findById },
        { certificates, dpsSequences, requireCertificateView },
      );
      return {
        handler,
        certificates,
        dpsSequences,
        requireCertificateView,
        findById,
      };
    }

    it('points the company to the certificate', async () => {
      const { handler, certificates, requireCertificateView } = setup();
      const result = await handler(
        { company_id: companyId, certificate_id: CERT },
        ctx,
      );
      expect(requireCertificateView).toHaveBeenCalled();
      expect(certificates.assertAssignable).toHaveBeenCalledWith(
        companyId,
        CERT,
        'tenant-1',
        'test',
      );
      expect(certificates.assignToCompany).toHaveBeenCalledWith(
        companyId,
        CERT,
        'tenant-1',
        'test',
      );
      expect(update).not.toHaveBeenCalled();
      expect(result).toMatchObject({ certificate_id: CERT, dps_series: '2' });
    });

    it('null detaches the company from an office certificate', async () => {
      const { handler, certificates } = setup();
      await handler({ company_id: companyId, certificate_id: null }, ctx);
      expect(certificates.assignToCompany).toHaveBeenCalledWith(
        companyId,
        null,
        'tenant-1',
        'test',
      );
    });

    it('refuses detaching the own certificate with a clear code and saves nothing', async () => {
      const { handler, certificates } = setup();
      certificates.assertAssignable.mockRejectedValue(
        new CertificateDetachNotAllowedError(),
      );
      await expect(
        handler(
          { company_id: companyId, trade_name: 'x', certificate_id: null },
          ctx,
        ),
      ).rejects.toThrow(/CERTIFICATE_DETACH_NOT_ALLOWED/);
      expect(update).not.toHaveBeenCalled();
      expect(certificates.assignToCompany).not.toHaveBeenCalled();
    });

    it('explains the disabled office mode', async () => {
      const { handler, certificates } = setup();
      certificates.assertAssignable.mockRejectedValue(
        new ProxyModeDisabledError(),
      );
      await expect(
        handler({ company_id: companyId, certificate_id: CERT }, ctx),
      ).rejects.toThrow(/PROXY_MODE_DISABLED.*workspace_settings_update/);
    });

    it('needs the right to see certificates', async () => {
      const { handler, requireCertificateView, certificates } = setup();
      requireCertificateView.mockRejectedValue(new Error('sem permissão'));
      await expect(
        handler({ company_id: companyId, certificate_id: CERT }, ctx),
      ).rejects.toThrow('sem permissão');
      expect(certificates.assertAssignable).not.toHaveBeenCalled();
    });

    it('changes the DPS series while it is still free', async () => {
      const { handler, dpsSequences } = setup();
      const result = await handler(
        { company_id: companyId, dps_series: '007' },
        ctx,
      );
      expect(dpsSequences.changeSeriesIfUnused).toHaveBeenCalledWith(
        companyId,
        'tenant-1',
        'test',
        '7',
      );
      expect(result).toMatchObject({ dps_series: '7' });
    });

    it('does not touch a series that is already the current one', async () => {
      const { handler, dpsSequences } = setup();
      dpsSequences.current.mockResolvedValue({ series: '7', lastNumber: 3 });
      await handler({ company_id: companyId, dps_series: '7' }, ctx);
      expect(dpsSequences.changeSeriesIfUnused).not.toHaveBeenCalled();
    });

    it('changes the series last, after the other fields and the certificate', async () => {
      const { handler, dpsSequences, certificates } = setup();
      await handler(
        {
          company_id: companyId,
          trade_name: 'x',
          certificate_id: CERT,
          dps_series: '9',
        },
        ctx,
      );
      const order = (m: jest.Mock) => m.mock.invocationCallOrder[0];
      expect(order(dpsSequences.changeSeriesIfUnused)).toBeGreaterThan(
        order(update),
      );
      expect(order(dpsSequences.changeSeriesIfUnused)).toBeGreaterThan(
        order(certificates.assignToCompany),
      );
    });

    it('explains DPS_SERIES_LOCKED and says the other fields were already saved', async () => {
      const { handler, dpsSequences } = setup();
      dpsSequences.changeSeriesIfUnused.mockResolvedValue('locked');
      await expect(
        handler(
          { company_id: companyId, trade_name: 'x', dps_series: '9' },
          ctx,
        ),
      ).rejects.toThrow(/DPS_SERIES_LOCKED.*já foram salvas/);
    });

    it('accepts the series as a number too', async () => {
      const { handler, dpsSequences } = setup();
      await handler({ company_id: companyId, dps_series: 7 }, ctx);
      expect(dpsSequences.changeSeriesIfUnused).toHaveBeenCalledWith(
        companyId,
        'tenant-1',
        'test',
        '7',
      );
    });

    it('refuses an invalid series', async () => {
      const { handler, dpsSequences } = setup();
      await expect(
        handler({ company_id: companyId, dps_series: 'abc' }, ctx),
      ).rejects.toThrow(/DPS_SERIES_INVALID/);
      expect(dpsSequences.changeSeriesIfUnused).not.toHaveBeenCalled();
    });

    it('rejects a malformed certificate_id', async () => {
      const { handler } = setup();
      await expect(
        handler({ company_id: companyId, certificate_id: 'x' }, ctx),
      ).rejects.toThrow(/certificate_id/);
    });
  });
});
