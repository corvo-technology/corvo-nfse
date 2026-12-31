import { randomUUID } from 'node:crypto';
import type {
  IRoadmapRepository,
  NewRoadmapItem,
  RoadmapItemRow,
  RoadmapStatus,
} from '../domain/roadmap';
import type { RoadmapNotifier } from './roadmap.notifier';
import { RoadmapService } from './roadmap.service';

/** In-memory stand-in of the repository, with the same rules (idempotent like, own suggestions only). */
class FakeRepository {
  rows: RoadmapItemRow[] = [];
  likes = new Set<string>();
  insertedAt = new Map<string, Date>();

  add(status: RoadmapStatus, extra: Partial<RoadmapItemRow> = {}) {
    const row: RoadmapItemRow = {
      id: randomUUID(),
      status,
      titlePt: 'Titulo',
      descriptionPt: 'Descricao longa',
      titleEn: null,
      descriptionEn: null,
      launchedAt: status === 'launched' ? '2026-12-01T00:00:00.000Z' : null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      suggestedByAuthUserId: null,
      suggestedByTenantId: null,
      likes: 0,
      ...extra,
    };
    this.rows.push(row);
    this.insertedAt.set(row.id, new Date());
    return row;
  }
  private count(id: string) {
    return [...this.likes].filter((k) => k.startsWith(`${id}:`)).length;
  }
  private withLikes(row: RoadmapItemRow) {
    return { ...row, likes: this.count(row.id) };
  }
  listByStatus = jest.fn((statuses: RoadmapStatus[]) =>
    Promise.resolve(
      this.rows
        .filter((r) => statuses.includes(r.status))
        .map((r) => this.withLikes(r)),
    ),
  );
  likedItemIds = jest.fn((user: string, ids: string[]) =>
    Promise.resolve(
      new Set(ids.filter((id) => this.likes.has(`${id}:${user}`))),
    ),
  );
  find = jest.fn((id: string) => {
    const row = this.rows.find((r) => r.id === id);
    return Promise.resolve(row ? this.withLikes(row) : null);
  });
  like = jest.fn((id: string, user: string) => {
    this.likes.add(`${id}:${user}`);
    return Promise.resolve();
  });
  unlike = jest.fn((id: string, user: string) => {
    this.likes.delete(`${id}:${user}`);
    return Promise.resolve();
  });
  countLikes = jest.fn((id: string) => Promise.resolve(this.count(id)));
  suggestionsBy = jest.fn((user: string) =>
    Promise.resolve(this.rows.filter((r) => r.suggestedByAuthUserId === user)),
  );
  countPendingBy = jest.fn((user: string) =>
    Promise.resolve(
      this.rows.filter(
        (r) => r.suggestedByAuthUserId === user && r.status === 'pending',
      ).length,
    ),
  );
  countSuggestedSince = jest.fn((user: string, since: Date) =>
    Promise.resolve(
      this.rows.filter(
        (r) =>
          r.suggestedByAuthUserId === user &&
          (this.insertedAt.get(r.id) ?? 0) >= since,
      ).length,
    ),
  );
  insert = jest.fn((item: NewRoadmapItem) =>
    Promise.resolve(
      this.add(item.status, {
        titlePt: item.titlePt,
        descriptionPt: item.descriptionPt,
        suggestedByAuthUserId: item.suggestedByAuthUserId ?? null,
        suggestedByTenantId: item.suggestedByTenantId ?? null,
      }),
    ),
  );
}

const userA = randomUUID();
const userB = randomUUID();
const tenant = randomUUID();

function setup() {
  const repo = new FakeRepository();
  const notifier = {
    suggestionCreated: jest.fn().mockResolvedValue(undefined),
  };
  const service = new RoadmapService(
    repo as unknown as IRoadmapRepository,
    notifier as unknown as RoadmapNotifier,
  );
  return { repo, notifier, service };
}

const text = {
  title: 'Exportar para Excel',
  description: 'Quero exportar as notas em planilha.',
};

describe('RoadmapService', () => {
  describe('curtir', () => {
    it.each(['pending', 'declined', 'archived'] as const)(
      'item %s retorna 404 ROADMAP_ITEM_NOT_FOUND',
      async (status) => {
        const { repo, service } = setup();
        const item = repo.add(status);
        await expect(
          service.like(item.id, userA, tenant),
        ).rejects.toMatchObject({
          status: 404,
          response: { code: 'ROADMAP_ITEM_NOT_FOUND' },
        });
        await expect(service.unlike(item.id, userA)).rejects.toMatchObject({
          status: 404,
        });
        expect(repo.like).not.toHaveBeenCalled();
      },
    );

    it('item inexistente retorna 404', async () => {
      const { service } = setup();
      await expect(
        service.like(randomUUID(), userA, tenant),
      ).rejects.toMatchObject({
        status: 404,
      });
    });

    it('item launched retorna 409 ROADMAP_ITEM_CLOSED', async () => {
      const { repo, service } = setup();
      const item = repo.add('launched');
      await expect(service.like(item.id, userA, tenant)).rejects.toMatchObject({
        status: 409,
        response: { code: 'ROADMAP_ITEM_CLOSED' },
      });
      expect(repo.like).not.toHaveBeenCalled();
    });

    it.each(['idea', 'planned', 'in_progress'] as const)(
      'aceita curtida em %s',
      async (status) => {
        const { repo, service } = setup();
        const item = repo.add(status);
        await expect(service.like(item.id, userA, tenant)).resolves.toEqual({
          likes: 1,
          likedByMe: true,
        });
      },
    );

    it('curtir duas vezes é idempotente: mesma contagem e nenhum erro', async () => {
      const { repo, service } = setup();
      const item = repo.add('idea');
      const first = await service.like(item.id, userA, tenant);
      const second = await service.like(item.id, userA, tenant);
      expect(second).toEqual(first);
      expect(second.likes).toBe(1);
    });

    it('descurtir sem ter curtido é idempotente: mesma contagem e nenhum erro', async () => {
      const { repo, service } = setup();
      const item = repo.add('idea');
      await service.like(item.id, userB, tenant);
      await expect(service.unlike(item.id, userA)).resolves.toEqual({
        likes: 1,
        likedByMe: false,
      });
      await expect(service.unlike(item.id, userA)).resolves.toEqual({
        likes: 1,
        likedByMe: false,
      });
    });

    it('a curtida é por pessoa: duas pessoas somam 2', async () => {
      const { repo, service } = setup();
      const item = repo.add('planned');
      await service.like(item.id, userA, tenant);
      expect((await service.like(item.id, userB, tenant)).likes).toBe(2);
    });
  });

  describe('visão de quem não sugeriu', () => {
    it('a sugestão de outro usuário não aparece em "minhas sugestões" nem no endpoint público, até ser aprovada', async () => {
      const { repo, service } = setup();
      const theirs = await service.suggest(userB, tenant, text);
      expect((await service.board(userA)).mySuggestions).toEqual([]);
      expect((await service.board(userA)).items).toEqual([]);
      expect(await service.publicItems()).toEqual([]);
      expect(
        (await service.board(userB)).mySuggestions.map((s) => s.id),
      ).toEqual([theirs.id]);

      // Approved by the owner (status idea): now it is public, still not in userA's own list.
      repo.rows.find((r) => r.id === theirs.id)!.status = 'idea';
      expect((await service.publicItems()).map((i) => i.id)).toEqual([
        theirs.id,
      ]);
      expect((await service.board(userA)).mySuggestions).toEqual([]);
    });

    it('o endpoint público não traz likedByMe nem o autor', async () => {
      const { repo, service } = setup();
      repo.add('idea', {
        suggestedByAuthUserId: userB,
        suggestedByTenantId: tenant,
      });
      const [item] = await service.publicItems();
      expect(Object.keys(item).sort()).toEqual(
        [
          'descriptionEn',
          'descriptionPt',
          'id',
          'launchedAt',
          'likes',
          'status',
          'titleEn',
          'titlePt',
        ].sort(),
      );
      const [mine] = (await service.board(userA)).items;
      expect(mine.likedByMe).toBe(false);
      expect(JSON.stringify(mine)).not.toContain(userB);
      expect(JSON.stringify(mine)).not.toContain(tenant);
    });

    it('item arquivado não sai na lista pública nem na do painel', async () => {
      const { repo, service } = setup();
      repo.add('archived', { launchedAt: '2026-11-01T00:00:00.000Z' });
      expect(await service.publicItems()).toEqual([]);
      expect((await service.board(userA)).items).toEqual([]);
    });

    it('a lista de membros não inclui pending nem declined', async () => {
      const { repo, service } = setup();
      repo.add('pending');
      repo.add('declined');
      const visible = repo.add('in_progress');
      expect((await service.board(userA)).items.map((i) => i.id)).toEqual([
        visible.id,
      ]);
    });
  });

  describe('sugerir', () => {
    it('grava em pt como pending e avisa o dono uma vez', async () => {
      const { repo, notifier, service } = setup();
      const created = await service.suggest(userA, tenant, {
        title: '  Exportar para Excel  ',
        description: ' Quero exportar as notas em planilha. ',
      });
      expect(created).toMatchObject({
        title: 'Exportar para Excel',
        status: 'pending',
      });
      expect(repo.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'pending',
          titlePt: 'Exportar para Excel',
          descriptionPt: 'Quero exportar as notas em planilha.',
          suggestedByAuthUserId: userA,
        }),
      );
      expect(notifier.suggestionCreated).toHaveBeenCalledTimes(1);
    });

    it('um aviso que falha não derruba a sugestão', async () => {
      const { notifier, service } = setup();
      notifier.suggestionCreated.mockRejectedValueOnce(new Error('fila fora'));
      await expect(service.suggest(userA, tenant, text)).resolves.toMatchObject(
        {
          status: 'pending',
        },
      );
    });

    it('título com 81 caracteres retorna 422', async () => {
      const { service } = setup();
      await expect(
        service.suggest(userA, tenant, { ...text, title: 'a'.repeat(81) }),
      ).rejects.toMatchObject({ status: 422 });
    });

    it('descrição com 9 caracteres retorna 422; com 10, passa', async () => {
      const { service } = setup();
      await expect(
        service.suggest(userA, tenant, { ...text, description: 'a'.repeat(9) }),
      ).rejects.toMatchObject({ status: 422 });
      await expect(
        service.suggest(userA, tenant, {
          ...text,
          description: 'a'.repeat(10),
        }),
      ).resolves.toBeDefined();
    });

    it('conta o tamanho depois do trim', async () => {
      const { service } = setup();
      await expect(
        service.suggest(userA, tenant, { ...text, title: '  ab  ' }),
      ).rejects.toMatchObject({ status: 422 });
    });

    it('no máximo 5 pending por usuário (409 ROADMAP_SUGGESTION_LIMIT), sem afetar os outros', async () => {
      const { service } = setup();
      for (let i = 0; i < 5; i += 1) await service.suggest(userA, tenant, text);
      await expect(service.suggest(userA, tenant, text)).rejects.toMatchObject({
        status: 409,
        response: { code: 'ROADMAP_SUGGESTION_LIMIT' },
      });
      await expect(service.suggest(userB, tenant, text)).resolves.toBeDefined();
    });

    it('no máximo 10 sugestões em 24 h, mesmo com as antigas já aprovadas', async () => {
      const { repo, service } = setup();
      for (let i = 0; i < 10; i += 1) {
        repo.add('idea', { suggestedByAuthUserId: userA });
      }
      await expect(service.suggest(userA, tenant, text)).rejects.toMatchObject({
        status: 409,
        response: { code: 'ROADMAP_SUGGESTION_LIMIT' },
      });
      // Older than 24 h no longer counts.
      for (const id of repo.insertedAt.keys())
        repo.insertedAt.set(id, new Date(Date.now() - 25 * 3_600_000));
      await expect(service.suggest(userA, tenant, text)).resolves.toBeDefined();
    });
  });
});
