import type {
  AdminRoadmapRow,
  IRoadmapRepository,
} from '@/modules/roadmap/domain/roadmap';
import type { PlatformAdminAuditRepository } from '../infra/platform-admin-audit.repository';
import { PlatformRoadmapService } from './platform-roadmap.service';

const actor = { authUserId: 'u1', email: 'dono@example.com', ipHash: null };

const row = (over: Partial<AdminRoadmapRow> = {}): AdminRoadmapRow => ({
  id: 'i1',
  status: 'pending',
  titlePt: 'Titulo original',
  descriptionPt: 'Descricao original longa',
  titleEn: null,
  descriptionEn: null,
  launchedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  suggestedByAuthUserId: 'author-id',
  suggestedByTenantId: 'tenant-id',
  likes: 0,
  workspaces: 0,
  payingWorkspaces: 0,
  ...over,
});

function setup(current: AdminRoadmapRow = row()) {
  const state = { row: current };
  const repository = {
    adminList: jest.fn(() => Promise.resolve([state.row])),
    find: jest.fn((id: string) =>
      Promise.resolve(id === state.row.id ? state.row : null),
    ),
    insert: jest.fn((item: { status: AdminRoadmapRow['status'] }) =>
      Promise.resolve((state.row = row({ ...item, id: 'new' }))),
    ),
    update: jest.fn((id: string, patch: Partial<AdminRoadmapRow>) =>
      Promise.resolve(
        id === state.row.id ? (state.row = { ...state.row, ...patch }) : null,
      ),
    ),
    remove: jest.fn(),
  };
  const audit = { insert: jest.fn().mockResolvedValue({}) };
  const service = new PlatformRoadmapService(
    repository as unknown as IRoadmapRepository,
    audit as unknown as PlatformAdminAuditRepository,
  );
  return { service, repository, audit };
}

describe('PlatformRoadmapService', () => {
  it('lista com curtidas, workspaces, pagantes e se veio de cliente, sem dizer de quem', async () => {
    const { service } = setup(
      row({ likes: 4, workspaces: 3, payingWorkspaces: 1 }),
    );
    const [item] = await service.list();
    expect(item).toMatchObject({
      likes: 4,
      workspaces: 3,
      payingWorkspaces: 1,
      suggested: true,
    });
    expect(JSON.stringify(item)).not.toContain('author-id');
    expect(JSON.stringify(item)).not.toContain('tenant-id');
  });

  it('PATCH de pending para idea com o texto editado, e grava a auditoria com ids e status (sem o texto)', async () => {
    const { service, repository, audit } = setup();
    await service.update(actor, 'i1', {
      status: 'idea',
      titlePt: '  Titulo ajustado  ',
      descriptionPt: 'Descricao ajustada pelo dono',
    });
    expect(repository.update).toHaveBeenCalledWith('i1', {
      status: 'idea',
      titlePt: 'Titulo ajustado',
      descriptionPt: 'Descricao ajustada pelo dono',
    });
    expect(audit.insert).toHaveBeenCalledTimes(1);
    const [[event]] = audit.insert.mock.calls as [[Record<string, unknown>]];
    expect(event).toMatchObject({
      action: 'roadmap.update',
      actorUserId: 'u1',
      success: true,
      payload: { itemId: 'i1', statusBefore: 'pending', statusAfter: 'idea' },
    });
    expect(JSON.stringify(event)).not.toContain('Descricao ajustada');
  });

  it('o dono pode mover de qualquer status para qualquer outro', async () => {
    const { service } = setup(row({ status: 'declined' }));
    await expect(
      service.update(actor, 'i1', { status: 'launched' }),
    ).resolves.toBeDefined();
  });

  it('PATCH de item que não existe: 404', async () => {
    const { service, audit } = setup();
    await expect(
      service.update(actor, 'outro', { status: 'idea' }),
    ).rejects.toMatchObject({
      status: 404,
    });
    expect(audit.insert).not.toHaveBeenCalled();
  });

  it('texto fora dos limites: 422', async () => {
    const { service } = setup();
    await expect(
      service.update(actor, 'i1', { titlePt: 'a'.repeat(81) }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      service.create(actor, {
        status: 'idea',
        titlePt: 'ok',
        descriptionPt: 'Descricao longa',
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('o texto em inglês pode ser limpo com null', async () => {
    const { service, repository } = setup(row({ titleEn: 'Old title' }));
    await service.update(actor, 'i1', { titleEn: null });
    expect(repository.update).toHaveBeenCalledWith('i1', { titleEn: null });
  });

  it('cria e audita roadmap.create', async () => {
    const { service, audit } = setup();
    await service.create(actor, {
      status: 'planned',
      titlePt: 'Novo item',
      descriptionPt: 'Descricao do novo item',
      titleEn: 'New item',
    });
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'roadmap.create',
        payload: { itemId: 'new', statusBefore: null, statusAfter: 'planned' },
      }),
    );
  });

  describe('apagar', () => {
    it('item com curtidas retorna 409 ROADMAP_ITEM_HAS_LIKES e não audita', async () => {
      const { service, repository, audit } = setup();
      repository.remove.mockResolvedValue('has_likes');
      await expect(service.remove(actor, 'i1')).rejects.toMatchObject({
        status: 409,
        response: { code: 'ROADMAP_ITEM_HAS_LIKES' },
      });
      expect(audit.insert).not.toHaveBeenCalled();
    });

    it('item que não existe retorna 404', async () => {
      const { service, repository } = setup();
      repository.remove.mockResolvedValue('not_found');
      await expect(service.remove(actor, 'x')).rejects.toMatchObject({
        status: 404,
      });
    });

    it('apaga o item sem curtidas e audita roadmap.delete com o status anterior', async () => {
      const { service, repository, audit } = setup(row({ status: 'idea' }));
      repository.remove.mockResolvedValue('removed');
      await expect(service.remove(actor, 'i1')).resolves.toBeUndefined();
      expect(audit.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'roadmap.delete',
          payload: { itemId: 'i1', statusBefore: 'idea', statusAfter: null },
        }),
      );
    });
  });
});
