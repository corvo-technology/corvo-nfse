import { TenantSettingsService } from './tenant-settings.service';
import type { ITenantSettingsRepository } from '../domain/tenant-settings.repository';
import {
  effectiveDefaultDpsSeries,
  type TenantSettings,
} from '../domain/tenant-settings';

const base: TenantSettings = {
  id: 'id',
  tenantId: 't1',
  timezone: 'UTC',
  businessHoursStart: 9,
  businessHoursEnd: 18,
  businessDays: [1, 2, 3, 4, 5],
  proxyMode: false,
  defaultDpsSeries: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('TenantSettingsService', () => {
  it('tenant sem linha nasce com proxyMode=false e série padrão nula', async () => {
    const repo = {
      findByTenantId: jest.fn().mockResolvedValue(null),
      save: jest.fn((s: TenantSettings) => Promise.resolve(s)),
      update: jest.fn(),
    };
    const settings = await new TenantSettingsService(
      repo as unknown as ITenantSettingsRepository,
    ).getSettings('t1');
    expect(settings.proxyMode).toBe(false);
    expect(settings.defaultDpsSeries).toBeNull();
  });

  it('updateSettings repassa proxyMode e defaultDpsSeries ao repositório', async () => {
    const repo = {
      findByTenantId: jest.fn().mockResolvedValue(base),
      save: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
    };
    await new TenantSettingsService(
      repo as unknown as ITenantSettingsRepository,
    ).updateSettings('t1', { proxyMode: true, defaultDpsSeries: '7' });
    expect(repo.update).toHaveBeenCalledWith(
      'id',
      't1',
      expect.objectContaining({ proxyMode: true, defaultDpsSeries: '7' }),
    );
  });
});

describe('effectiveDefaultDpsSeries', () => {
  it("é '1' no modo 1", () =>
    expect(effectiveDefaultDpsSeries(base)).toBe('1'));
  it("é '2' com o modo escritório ligado", () =>
    expect(effectiveDefaultDpsSeries({ ...base, proxyMode: true })).toBe('2'));
  it('o valor explícito vence', () => {
    expect(
      effectiveDefaultDpsSeries({
        ...base,
        proxyMode: true,
        defaultDpsSeries: '5',
      }),
    ).toBe('5');
    expect(effectiveDefaultDpsSeries({ ...base, defaultDpsSeries: '9' })).toBe(
      '9',
    );
  });
});
