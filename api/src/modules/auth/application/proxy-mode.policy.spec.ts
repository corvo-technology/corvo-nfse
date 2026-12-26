import type { ConfigService } from '@nestjs/config';
import { ProxyModePolicy } from './proxy-mode.policy';
import type { TenantSettingsService } from './tenant-settings.service';

function build(enabled: boolean | undefined, tenantProxyMode = false) {
  const config = { get: jest.fn().mockReturnValue(enabled) };
  const settings = {
    getSettings: jest.fn().mockResolvedValue({ proxyMode: tenantProxyMode }),
  };
  const policy = new ProxyModePolicy(
    config as unknown as ConfigService,
    settings as unknown as TenantSettingsService,
  );
  return { policy, settings };
}

describe('ProxyModePolicy', () => {
  it('a trava vem desligada quando a variável não existe', () => {
    expect(build(undefined).policy.featureEnabled()).toBe(false);
  });

  it('featureEnabled reflete NFSE_PROXY_MODE_ENABLED', () => {
    expect(build(true).policy.featureEnabled()).toBe(true);
    expect(build(false).policy.featureEnabled()).toBe(false);
  });

  it('assertCanEnter recusa com a trava desligada', () => {
    expect(() => build(false).policy.assertCanEnter()).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'PROXY_MODE_UNAVAILABLE' }),
      }),
    );
  });

  it('assertCanEnter passa com a trava ligada', () => {
    expect(() => build(true).policy.assertCanEnter()).not.toThrow();
  });

  it('assertTenantEnabled recusa quando o tenant não ligou o modo', async () => {
    await expect(
      build(true, false).policy.assertTenantEnabled('t1'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PROXY_MODE_DISABLED' }),
    });
  });

  it('assertTenantEnabled passa quando o tenant ligou o modo, mesmo com a trava desligada', async () => {
    await expect(
      build(false, true).policy.assertTenantEnabled('t1'),
    ).resolves.toBeUndefined();
  });
});
