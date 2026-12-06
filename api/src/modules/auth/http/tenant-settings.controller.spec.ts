import { Reflector } from '@nestjs/core';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import type { ICertificateRepository } from '@/modules/certificate/domain/certificate.repository';
import { ProxyModeUnavailableError } from '@/modules/certificate/domain/proxy-errors';
import type { RequestWithAuthContext } from '../auth-context';
import { REQUIRED_TENANT_PERMISSION } from '../require-permission.decorator';
import type { ProxyModePolicy } from '../application/proxy-mode.policy';
import type { TenantSettingsService } from '../application/tenant-settings.service';
import { WorkspaceSettingsService } from '@/modules/certificate/application/workspace-settings.service';
import type { TenantSettings } from '../domain/tenant-settings';
import { TenantSettingsController } from './tenant-settings.controller';

const tenantId = 'tenant-1';
const req = {
  authContext: { activeTenantId: tenantId },
} as unknown as RequestWithAuthContext;

function settings(overrides: Partial<TenantSettings> = {}): TenantSettings {
  return {
    id: 's1',
    tenantId,
    timezone: 'UTC',
    businessHoursStart: 9,
    businessHoursEnd: 18,
    businessDays: [1, 2, 3, 4, 5],
    proxyMode: false,
    defaultDpsSeries: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function build(initial: TenantSettings = settings(), featureOn = true) {
  let current = initial;
  const service = {
    getSettings: jest.fn(() => Promise.resolve(current)),
    updateSettings: jest.fn(
      (_tenant: string, patch: Partial<TenantSettings>) => {
        current = { ...current, ...patch };
        return Promise.resolve(current);
      },
    ),
  };
  const policy = {
    featureEnabled: jest.fn(() => featureOn),
    assertCanEnter: jest.fn(() => {
      if (!featureOn) throw new ProxyModeUnavailableError();
    }),
  };
  const certificates = {
    countCompaniesOnProxyCertificates: jest.fn().mockResolvedValue(0),
  };
  const audit = new FakeAccountAudit();
  const controller = new TenantSettingsController(
    new WorkspaceSettingsService(
      service as unknown as TenantSettingsService,
      policy as unknown as ProxyModePolicy,
      certificates as unknown as ICertificateRepository,
      audit,
    ),
  );
  return { controller, service, policy, certificates, audit };
}

describe('TenantSettingsController', () => {
  it('reads the settings with the effective series and the availability', async () => {
    const { controller } = build(settings({ proxyMode: true }));
    expect(await controller.get(req)).toEqual({
      data: {
        proxyMode: true,
        defaultDpsSeries: null,
        effectiveDefaultDpsSeries: '2',
        proxyModeAvailable: true,
      },
    });
  });

  it('only reads the tenant of the caller', async () => {
    const { controller, service } = build();
    await controller.get(req);
    expect(service.getSettings).toHaveBeenCalledWith(tenantId);
  });

  it('turns the mode on and audits it', async () => {
    const { controller, service, audit } = build();
    const out = await controller.update({ proxyMode: true }, req);
    expect(service.updateSettings).toHaveBeenCalledWith(tenantId, {
      proxyMode: true,
    });
    expect(out.data.proxyMode).toBe(true);
    expect(audit.events[0]).toMatchObject({
      action: 'settings.proxy_mode_changed',
      metadata: { from: false, to: true },
    });
  });

  it('answers PROXY_MODE_UNAVAILABLE when the switch is off, saving nothing', async () => {
    const { controller, service } = build(settings(), false);
    await expect(
      controller.update({ proxyMode: true }, req),
    ).rejects.toBeInstanceOf(ProxyModeUnavailableError);
    expect(service.updateSettings).not.toHaveBeenCalled();
  });

  it('refuses to turn the mode off while companies use an office certificate', async () => {
    const { controller, service, certificates } = build(
      settings({ proxyMode: true }),
    );
    certificates.countCompaniesOnProxyCertificates.mockResolvedValue(4);
    await expect(
      controller.update({ proxyMode: false }, req),
    ).rejects.toMatchObject({
      response: { code: 'PROXY_MODE_IN_USE', details: { companies: 4 } },
    });
    expect(service.updateSettings).not.toHaveBeenCalled();
  });

  it('turns the mode off when no company uses it', async () => {
    const { controller } = build(settings({ proxyMode: true }));
    const out = await controller.update({ proxyMode: false }, req);
    expect(out.data.proxyMode).toBe(false);
  });

  it('turning off works even when the release switch is off', async () => {
    const { controller } = build(settings({ proxyMode: true }), false);
    const out = await controller.update({ proxyMode: false }, req);
    expect(out.data.proxyMode).toBe(false);
  });

  it('does not audit when nothing about the mode changed', async () => {
    const { controller, audit } = build(settings({ proxyMode: true }));
    await controller.update({ proxyMode: true }, req);
    expect(audit.events).toHaveLength(0);
  });

  it('normalizes the default series and accepts null to clear it', async () => {
    const { controller, service } = build();
    await controller.update({ defaultDpsSeries: '007' }, req);
    expect(service.updateSettings).toHaveBeenLastCalledWith(tenantId, {
      defaultDpsSeries: '7',
    });
    const out = await controller.update({ defaultDpsSeries: null }, req);
    expect(out.data.defaultDpsSeries).toBeNull();
  });

  it.each(['abc', '90000', '0'])('refuses the series %p', async (series) => {
    const { controller, service } = build();
    await expect(
      controller.update({ defaultDpsSeries: series }, req),
    ).rejects.toMatchObject({ response: { code: 'DPS_SERIES_INVALID' } });
    expect(service.updateSettings).not.toHaveBeenCalled();
  });

  it('asks for the right permissions', () => {
    const reflector = new Reflector();
    const perm = (name: 'get' | 'update') =>
      reflector.get<string>(
        REQUIRED_TENANT_PERMISSION,
        TenantSettingsController.prototype[name],
      );
    expect(perm('get')).toBe('nfse.companies.view');
    expect(perm('update')).toBe('settings.manage');
  });
});
