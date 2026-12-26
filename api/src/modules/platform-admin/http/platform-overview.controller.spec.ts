import { PLATFORM_ADMIN_ONLY } from '@/modules/auth/platform-admin-only.decorator';
import { PlatformOverviewController } from './platform-overview.controller';
import type { PlatformOverviewReadRepository } from '../infra/read/platform-overview.read-repository';
import type { PlatformBusinessReadRepository } from '../infra/read/platform-business.read-repository';

describe('PlatformOverviewController', () => {
  it('devolve { data: snapshot } e tem PLATFORM_ADMIN_ONLY', async () => {
    const snapshot = { users: { total: 1 } };
    const repo = {
      snapshot: jest.fn().mockResolvedValue(snapshot),
    } as unknown as PlatformOverviewReadRepository;
    const business = {} as unknown as PlatformBusinessReadRepository;
    const controller = new PlatformOverviewController(repo, business);
    await expect(controller.overview()).resolves.toEqual({ data: snapshot });
    expect(repo.snapshot).toHaveBeenCalledWith(expect.any(Date));
    expect(
      Reflect.getMetadata(PLATFORM_ADMIN_ONLY, PlatformOverviewController),
    ).toBe(true);
    expect(Reflect.getMetadata('path', PlatformOverviewController)).toBe(
      'platform/overview',
    );
  });

  it('GET business devolve os números do mês', async () => {
    const snapshot = { monthStart: 'x', billing: null, documents: {} };
    const business = {
      snapshot: jest.fn().mockResolvedValue(snapshot),
    } as unknown as PlatformBusinessReadRepository;
    const controller = new PlatformOverviewController(
      {} as PlatformOverviewReadRepository,
      business,
    );
    await expect(controller.businessNumbers()).resolves.toEqual({
      data: snapshot,
    });
    expect(business.snapshot).toHaveBeenCalledWith(expect.any(Date));
    expect(
      Reflect.getMetadata(
        'path',
        PlatformOverviewController.prototype.businessNumbers,
      ),
    ).toBe('business');
  });
});
