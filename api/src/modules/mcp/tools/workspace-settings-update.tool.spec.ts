import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import {
  ProxyModeInUseError,
  ProxyModeUnavailableError,
} from '@/modules/certificate/domain/proxy-errors';
import { DpsSeriesInvalidError } from '@/modules/company/domain/dps-series';
import { createWorkspaceSettingsUpdateHandler } from './workspace-settings-update.tool';

const ctx = {
  tenantId: 'tenant-1',
  activeTenantId: 'tenant-1',
} as unknown as AuthContext;

const off = {
  proxyMode: false,
  defaultDpsSeries: null,
  effectiveDefaultDpsSeries: '1',
  proxyModeAvailable: true,
};
const on = {
  proxyMode: true,
  defaultDpsSeries: '3',
  effectiveDefaultDpsSeries: '3',
  proxyModeAvailable: true,
};

function setup() {
  const settings = {
    get: jest.fn().mockResolvedValue(off),
    check: jest.fn().mockResolvedValue({ patch: { proxyMode: true } }),
    update: jest.fn().mockResolvedValue(on),
  };
  return { settings, handler: createWorkspaceSettingsUpdateHandler(settings) };
}

describe('workspace_settings_update', () => {
  it('without confirm only shows a preview and changes nothing', async () => {
    const { settings, handler } = setup();
    const result = await handler({ proxy_mode: true }, ctx);
    expect(result).toMatchObject({
      status: 'preview',
      done: false,
      preview: {
        current: { proxy_mode: false },
        changes: { proxy_mode: 'turn on', default_dps_series: 'unchanged' },
      },
    });
    expect(settings.update).not.toHaveBeenCalled();
    expect(settings.check).toHaveBeenCalledWith('tenant-1', {
      proxyMode: true,
    });
  });

  it('with confirm: true updates the workspace and answers in snake_case', async () => {
    const { settings, handler } = setup();
    const result = await handler(
      { proxy_mode: true, default_dps_series: '3', confirm: true },
      ctx,
    );
    expect(settings.update).toHaveBeenCalledWith('tenant-1', {
      proxyMode: true,
      defaultDpsSeries: '3',
    });
    expect(result).toMatchObject({
      done: true,
      settings: { proxy_mode: true, default_dps_series: '3' },
    });
  });

  it('null clears the default series', async () => {
    const { settings, handler } = setup();
    await handler(
      { proxy_mode: false, default_dps_series: null, confirm: true },
      ctx,
    );
    expect(settings.update).toHaveBeenCalledWith('tenant-1', {
      proxyMode: false,
      defaultDpsSeries: null,
    });
  });

  it('explains PROXY_MODE_UNAVAILABLE in the preview, when the operator switch is off', async () => {
    const { settings, handler } = setup();
    settings.check.mockRejectedValue(new ProxyModeUnavailableError());
    await expect(handler({ proxy_mode: true }, ctx)).rejects.toThrow(
      /PROXY_MODE_UNAVAILABLE.*NFSE_PROXY_MODE_ENABLED/,
    );
    expect(settings.update).not.toHaveBeenCalled();
  });

  it('explains PROXY_MODE_UNAVAILABLE on confirm too', async () => {
    const { settings, handler } = setup();
    settings.update.mockRejectedValue(new ProxyModeUnavailableError());
    await expect(
      handler({ proxy_mode: true, confirm: true }, ctx),
    ).rejects.toThrow(/PROXY_MODE_UNAVAILABLE/);
  });

  it('explains what to do when companies still use the office certificate', async () => {
    const { settings, handler } = setup();
    settings.check.mockRejectedValue(new ProxyModeInUseError(4));
    await expect(handler({ proxy_mode: false }, ctx)).rejects.toThrow(
      /PROXY_MODE_IN_USE.*certificate_id: null/,
    );
  });

  it('shows an invalid series as its code', async () => {
    const { settings, handler } = setup();
    settings.check.mockRejectedValue(new DpsSeriesInvalidError());
    await expect(
      handler({ proxy_mode: true, default_dps_series: 'abc' }, ctx),
    ).rejects.toThrow(/DPS_SERIES_INVALID/);
  });

  it('proxy_mode must be a boolean when sent, and one of the two fields is required', async () => {
    const { handler } = setup();
    await expect(handler({ proxy_mode: 'yes' }, ctx)).rejects.toThrow(
      /proxy_mode/,
    );
    await expect(handler({}, ctx)).rejects.toThrow(
      /at least one of proxy_mode, default_dps_series/,
    );
  });

  it('changes only the default series, as a number too, without touching the mode', async () => {
    const { settings, handler } = setup();
    settings.check.mockResolvedValue({ patch: { defaultDpsSeries: '4' } });
    const preview = await handler({ default_dps_series: 4 }, ctx);
    expect(preview).toMatchObject({
      preview: {
        changes: { proxy_mode: 'unchanged', default_dps_series: '4' },
      },
    });
    await handler({ default_dps_series: 4, confirm: true }, ctx);
    expect(settings.update).toHaveBeenCalledWith('tenant-1', {
      defaultDpsSeries: '4',
    });
  });
});
