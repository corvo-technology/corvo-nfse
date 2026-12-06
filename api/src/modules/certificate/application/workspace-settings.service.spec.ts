import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import type { ProxyModePolicy } from '@/modules/auth/application/proxy-mode.policy';
import type { TenantSettingsService } from '@/modules/auth/application/tenant-settings.service';
import type { TenantSettings } from '@/modules/auth/domain/tenant-settings';
import type { ICertificateRepository } from '../domain/certificate.repository';
import { WorkspaceSettingsService } from './workspace-settings.service';

const settings = (over: Partial<TenantSettings> = {}): TenantSettings =>
  ({
    id: 's1',
    tenantId: 't1',
    proxyMode: false,
    defaultDpsSeries: null,
    ...over,
  }) as TenantSettings;

function build(initial = settings(), featureOn = true, using = 0) {
  const store = {
    getSettings: jest.fn().mockResolvedValue(initial),
    updateSettings: jest.fn((_t: string, patch: Partial<TenantSettings>) =>
      Promise.resolve({ ...initial, ...patch }),
    ),
  };
  const policy = {
    featureEnabled: () => featureOn,
    assertCanEnter: () => {
      if (!featureOn) throw new Error('unavailable');
    },
  };
  const certificates = {
    countCompaniesOnProxyCertificates: jest.fn().mockResolvedValue(using),
  };
  const service = new WorkspaceSettingsService(
    store as unknown as TenantSettingsService,
    policy as unknown as ProxyModePolicy,
    certificates as unknown as ICertificateRepository,
    new FakeAccountAudit(),
  );
  return { service, store };
}

describe('WorkspaceSettingsService.check', () => {
  it('judges a change without writing anything', async () => {
    const { service, store } = build();
    const out = await service.check('t1', {
      proxyMode: true,
      defaultDpsSeries: '007',
    });
    expect(out.patch).toEqual({ proxyMode: true, defaultDpsSeries: '7' });
    expect(out.turning).toBe(true);
    expect(store.updateSettings).not.toHaveBeenCalled();
  });

  it('refuses turning on while the release switch is off, and turning off while in use', async () => {
    await expect(
      build(settings(), false).service.check('t1', { proxyMode: true }),
    ).rejects.toThrow('unavailable');
    await expect(
      build(settings({ proxyMode: true }), true, 3).service.check('t1', {
        proxyMode: false,
      }),
    ).rejects.toMatchObject({ response: { code: 'PROXY_MODE_IN_USE' } });
  });
});
