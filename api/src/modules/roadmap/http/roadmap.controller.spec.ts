import type { AuthContext } from '@/modules/auth/auth-context';
import type { RoadmapService } from '../application/roadmap.service';
import { PublicRoadmapController } from './public-roadmap.controller';
import { RoadmapController } from './roadmap.controller';

const context = (
  over: Partial<AuthContext> = {},
): { authContext: AuthContext } => ({
  authContext: {
    principalType: 'tenant_member',
    authUserId: 'u1',
    activeTenantId: 't1',
    role: 'admin',
    ...over,
  } as AuthContext,
});

function setup() {
  const service = {
    board: jest.fn().mockResolvedValue({ items: [], mySuggestions: [] }),
    like: jest.fn().mockResolvedValue({ likes: 1, likedByMe: true }),
    unlike: jest.fn().mockResolvedValue({ likes: 0, likedByMe: false }),
    suggest: jest.fn().mockResolvedValue({ id: 's1' }),
    publicItems: jest.fn().mockResolvedValue([]),
  };
  return {
    service,
    controller: new RoadmapController(service as unknown as RoadmapService),
  };
}

describe('RoadmapController', () => {
  it('usa o usuário e o workspace ativo da sessão', async () => {
    const { controller, service } = setup();
    await controller.like('item', context());
    expect(service.like).toHaveBeenCalledWith('item', 'u1', 't1');
    await controller.suggest(
      { title: 'Titulo', description: 'Descricao longa' },
      context(),
    );
    expect(service.suggest).toHaveBeenCalledWith('u1', 't1', expect.anything());
  });

  it.each(['admin', 'developer', 'billing'] as const)(
    'aceita o papel %s',
    async (role) => {
      const { controller } = setup();
      await expect(controller.list(context({ role }))).resolves.toBeDefined();
    },
  );

  it('sem workspace ativo: 403', async () => {
    const { controller, service } = setup();
    await expect(
      controller.list(context({ activeTenantId: '' })),
    ).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      controller.like('item', context({ activeTenantId: '' })),
    ).rejects.toMatchObject({
      status: 403,
    });
    expect(service.like).not.toHaveBeenCalled();
  });

  it('com API key: 403', async () => {
    const { controller } = setup();
    await expect(
      controller.list(context({ principalType: 'api_key' })),
    ).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      controller.suggest(
        { title: 'x', description: 'y' },
        context({ principalType: 'api_key' }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('sem contexto de autenticação: 401', async () => {
    const { controller } = setup();
    await expect(controller.list({})).rejects.toMatchObject({ status: 401 });
  });

  it('o endpoint público devolve só { items }', async () => {
    const { service } = setup();
    const result = await new PublicRoadmapController(
      service as unknown as RoadmapService,
    ).list();
    expect(result).toEqual({ data: { items: [] } });
  });
});
