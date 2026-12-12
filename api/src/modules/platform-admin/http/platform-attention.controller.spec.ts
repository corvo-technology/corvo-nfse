import { PLATFORM_ADMIN_ONLY } from '@/modules/auth/platform-admin-only.decorator';
import { PlatformAdminGuard } from '../platform-admin.guard';
import { PlatformAttentionController } from './platform-attention.controller';
import type { PlatformAttentionReadRepository } from '../infra/read/platform-attention.read-repository';
import type { PlatformHealthReadRepository } from '../infra/read/platform-health.read-repository';

describe('PlatformAttentionController', () => {
  it('GET health devolve os problemas da vigia e é só para admin', async () => {
    const snapshot = { monitorEnabled: true, open: [], resolvedLast24h: [] };
    const health = {
      snapshot: jest.fn().mockResolvedValue(snapshot),
    } as unknown as PlatformHealthReadRepository;
    const controller = new PlatformAttentionController(
      {} as PlatformAttentionReadRepository,
      health,
    );
    await expect(controller.getHealth()).resolves.toEqual({ data: snapshot });
    expect(health.snapshot).toHaveBeenCalledWith(expect.any(Date));
    expect(
      Reflect.getMetadata(PLATFORM_ADMIN_ONLY, PlatformAttentionController),
    ).toBe(true);
    expect(
      Reflect.getMetadata('__guards__', PlatformAttentionController),
    ).toContain(PlatformAdminGuard);
    expect(
      Reflect.getMetadata(
        'path',
        PlatformAttentionController.prototype.getHealth,
      ),
    ).toBe('health');
  });
});
