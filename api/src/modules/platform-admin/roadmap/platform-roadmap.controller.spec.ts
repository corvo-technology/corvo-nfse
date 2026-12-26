import 'reflect-metadata';
import { Logger, NotFoundException } from '@nestjs/common';
import { PLATFORM_ADMIN_ONLY } from '@/modules/auth/platform-admin-only.decorator';
import { PlatformAdminGuard } from '../platform-admin.guard';
import { PlatformRoadmapController } from './platform-roadmap.controller';

const actor = { authUserId: 'u', email: 'dono@example.com', ipHash: null };

describe('PlatformRoadmapController', () => {
  it('rotas sob platform/roadmap, protegidas pelo guard do dono', () => {
    expect(Reflect.getMetadata('path', PlatformRoadmapController)).toBe(
      'platform/roadmap',
    );
    expect(
      Reflect.getMetadata('__guards__', PlatformRoadmapController),
    ).toContain(PlatformAdminGuard);
    expect(
      Reflect.getMetadata(PLATFORM_ADMIN_ONLY, PlatformRoadmapController),
    ).toBe(true);
    expect(
      Reflect.getMetadata(
        '__httpCode__',
        PlatformRoadmapController.prototype.create,
      ),
    ).toBe(201);
    expect(
      Reflect.getMetadata(
        '__httpCode__',
        PlatformRoadmapController.prototype.remove,
      ),
    ).toBe(204);
  });

  it('quem não é o dono recebe 404 (guard)', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const policy = {
      resolve: jest.fn().mockResolvedValue({ isAdmin: false, email: 'a@b.co' }),
    };
    const config = {
      getOrThrow: jest.fn().mockReturnValue({ hmacSecret: 'test-secret-aaaa' }),
    };
    const guard = new PlatformAdminGuard(policy as never, config as never);
    const request = {
      authMode: 'cookie',
      authContext: { authUserId: 'u1', principalType: 'tenant_member' },
      headers: {},
    };
    await expect(
      guard.canActivate({
        switchToHttp: () => ({ getRequest: () => request }),
      } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    jest.restoreAllMocks();
  });

  it('repassa o ator e envolve a lista em { data: { items } }', async () => {
    const service = {
      list: jest.fn().mockResolvedValue([{ id: 'i1' }]),
      update: jest.fn().mockResolvedValue({ id: 'i1' }),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new PlatformRoadmapController(service as never);
    expect(await controller.list()).toEqual({
      data: { items: [{ id: 'i1' }] },
    });
    await controller.update({ platformAdmin: actor }, 'i1', { status: 'idea' });
    expect(service.update).toHaveBeenCalledWith(actor, 'i1', {
      status: 'idea',
    });
    await controller.remove({ platformAdmin: actor }, 'i1');
    expect(service.remove).toHaveBeenCalledWith(actor, 'i1');
  });
});
