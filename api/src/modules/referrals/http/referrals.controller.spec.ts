import { MODULE_METADATA } from '@nestjs/common/constants';
import { PUBLIC_ROUTE_KEY } from '@/modules/auth/application/public-route.decorator';
import { PlatformAdminGuard } from '@/modules/platform-admin/platform-admin.guard';
import { PublicReferralsController } from './public-referrals.controller';
import { ReferralsAdminController } from './referrals-admin.controller';
import { ReferralsController } from './referrals.controller';

describe('referral controllers', () => {
  const referrals = { summary: jest.fn().mockResolvedValue({}) };
  const controller = new ReferralsController(referrals as never, {} as never);
  const request = (authMode: string, context: Record<string, unknown>) =>
    ({
      authMode,
      authContext: {
        authUserId: 'u1',
        principalType: 'tenant_member',
        ...context,
      },
    }) as never;

  it('answers a person signed in to the dashboard', async () => {
    await controller.summary(request('cookie', {}));
    expect(referrals.summary).toHaveBeenCalledWith('u1');
  });

  it.each([
    ['an API key', 'api_key', {}],
    ['an MCP connection', 'cookie', { mcpConnectionId: 'c1' }],
    ['a machine principal', 'cookie', { principalType: 'api_key' }],
  ])('refuses %s', async (_name, mode, context) => {
    await expect(
      controller.summary(request(mode, context)),
    ).rejects.toMatchObject({
      response: { code: 'REFERRAL_SESSION_REQUIRED' },
    });
  });

  it('only the rules are public, and the admin routes sit behind the guard', () => {
    expect(
      Reflect.getMetadata(PUBLIC_ROUTE_KEY, PublicReferralsController),
    ).toBe(true);
    expect(
      Reflect.getMetadata(PUBLIC_ROUTE_KEY, ReferralsController),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata('__guards__', ReferralsAdminController),
    ).toContain(PlatformAdminGuard);
  });

  it.each([
    ['cloud', 3],
    ['self_hosted', 0],
  ])('%s registers %i controllers', (mode, count) => {
    const previous = process.env.DEPLOYMENT_MODE;
    process.env.DEPLOYMENT_MODE = mode;
    try {
      let controllers: unknown[] = [];
      jest.isolateModules(() => {
        /* eslint-disable @typescript-eslint/no-require-imports */
        const { ReferralsModule } =
          require('../referrals.module') as typeof import('../referrals.module');
        controllers = Reflect.getMetadata(
          MODULE_METADATA.CONTROLLERS,
          ReferralsModule,
        ) as unknown[];
        /* eslint-enable @typescript-eslint/no-require-imports */
      });
      expect(controllers).toHaveLength(count);
    } finally {
      if (previous === undefined) delete process.env.DEPLOYMENT_MODE;
      else process.env.DEPLOYMENT_MODE = previous;
    }
  });
});
