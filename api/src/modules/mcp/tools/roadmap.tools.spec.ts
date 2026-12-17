import 'reflect-metadata';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthContext } from '@/modules/auth/auth-context';
import {
  createRoadmapLikeHandler,
  createRoadmapListHandler,
  createRoadmapSuggestHandler,
} from './roadmap.tools';

const ctx = {
  authUserId: 'user-1',
  activeTenantId: 'tenant-1',
} as unknown as AuthContext;
const itemId = '09947127-2702-4f6d-9da8-cb463608d812';

describe('roadmap_list', () => {
  const board = jest.fn();
  beforeEach(() => jest.resetAllMocks());

  it('returns snake_case items and my suggestions, without personal data', async () => {
    board.mockResolvedValue({
      items: [
        {
          id: itemId,
          status: 'planned',
          titlePt: 'Exportar relatórios',
          descriptionPt: 'Exportar em planilha',
          titleEn: 'Export reports',
          descriptionEn: null,
          likes: 3,
          launchedAt: null,
          likedByMe: true,
        },
      ],
      mySuggestions: [
        {
          id: 'sug-1',
          title: 'Ideia',
          status: 'pending',
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ],
    });
    const result = await createRoadmapListHandler({ board })({}, ctx);
    expect(board).toHaveBeenCalledWith('user-1');
    expect(result).toEqual({
      items: [
        {
          id: itemId,
          status: 'planned',
          title: 'Exportar relatórios',
          description: 'Exportar em planilha',
          title_en: 'Export reports',
          likes: 3,
          liked_by_me: true,
          launched_at: null,
        },
      ],
      my_suggestions: [
        {
          id: 'sug-1',
          title: 'Ideia',
          status: 'pending',
          created_at: '2026-12-01T10:00:00.000Z',
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/user-1|tenant-1|suggestedBy/);
  });

  it('needs a signed-in person', async () => {
    await expect(
      createRoadmapListHandler({ board })({}, {
        activeTenantId: 't',
      } as unknown as AuthContext),
    ).rejects.toThrow(/signed in/);
  });
});

describe('roadmap_suggest', () => {
  const suggest = jest.fn();
  beforeEach(() => jest.resetAllMocks());
  const input = {
    title: '  Integração com contabilidade ',
    description: 'Enviar notas direto ao contador todo mês',
  };

  it('passes title and description and returns pending', async () => {
    suggest.mockResolvedValue({
      id: 'sug-1',
      title: 'Integração com contabilidade',
      status: 'pending',
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    const result = await createRoadmapSuggestHandler({ suggest })(input, ctx);
    expect(suggest).toHaveBeenCalledWith('user-1', 'tenant-1', {
      title: 'Integração com contabilidade',
      description: 'Enviar notas direto ao contador todo mês',
    });
    expect(result).toEqual({
      id: 'sug-1',
      title: 'Integração com contabilidade',
      status: 'pending',
      created_at: '2026-12-01T10:00:00.000Z',
    });
  });

  it('rejects out-of-range text before calling the service', async () => {
    await expect(
      createRoadmapSuggestHandler({ suggest })(
        { title: 'ab', description: input.description },
        ctx,
      ),
    ).rejects.toThrow(/Invalid input: title/);
    expect(suggest).not.toHaveBeenCalled();
  });

  it('shows the suggestion limit in a readable way', async () => {
    suggest.mockRejectedValue(
      new ConflictException({
        code: 'ROADMAP_SUGGESTION_LIMIT',
        message: 'You already have 5 suggestions waiting for review',
      }),
    );
    await expect(
      createRoadmapSuggestHandler({ suggest })(input, ctx),
    ).rejects.toThrow(
      'ROADMAP_SUGGESTION_LIMIT: You already have 5 suggestions waiting for review',
    );
  });

  it('includes the details of a 422', async () => {
    suggest.mockRejectedValue(
      new UnprocessableEntityException({
        code: 'ROADMAP_TEXT_INVALID',
        message: 'Invalid roadmap text',
        details: [{ message: 'title must have at least 3 characters' }],
      }),
    );
    await expect(
      createRoadmapSuggestHandler({ suggest })(input, ctx),
    ).rejects.toThrow(/title must have at least 3 characters/);
  });

  it('fails without an active workspace', async () => {
    await expect(
      createRoadmapSuggestHandler({ suggest })(input, {
        authUserId: 'user-1',
      } as unknown as AuthContext),
    ).rejects.toThrow(/workspace/);
    expect(suggest).not.toHaveBeenCalled();
  });
});

describe('roadmap_like', () => {
  const like = jest.fn();
  const unlike = jest.fn();
  beforeEach(() => jest.resetAllMocks());

  it('likes by default and when liked is true', async () => {
    like.mockResolvedValue({ likes: 4, likedByMe: true });
    const handler = createRoadmapLikeHandler({ like, unlike });
    expect(await handler({ item_id: itemId }, ctx)).toEqual({
      likes: 4,
      liked_by_me: true,
    });
    await handler({ item_id: itemId, liked: true }, ctx);
    expect(like).toHaveBeenCalledWith(itemId, 'user-1', 'tenant-1');
    expect(unlike).not.toHaveBeenCalled();
  });

  it('removes the like when liked is false', async () => {
    unlike.mockResolvedValue({ likes: 2, likedByMe: false });
    const result = await createRoadmapLikeHandler({ like, unlike })(
      { item_id: itemId, liked: false },
      ctx,
    );
    expect(unlike).toHaveBeenCalledWith(itemId, 'user-1');
    expect(like).not.toHaveBeenCalled();
    expect(result).toEqual({ likes: 2, liked_by_me: false });
  });

  it('rejects an invalid item_id', async () => {
    await expect(
      createRoadmapLikeHandler({ like, unlike })({ item_id: 'x' }, ctx),
    ).rejects.toThrow(/Invalid input: item_id/);
  });

  it('fails without an active workspace', async () => {
    await expect(
      createRoadmapLikeHandler({ like, unlike })({ item_id: itemId }, {
        authUserId: 'user-1',
      } as unknown as AuthContext),
    ).rejects.toThrow(/workspace/);
  });

  it('passes a closed item error on', async () => {
    like.mockRejectedValue(
      new ConflictException({
        code: 'ROADMAP_ITEM_CLOSED',
        message: 'This item was already launched and no longer takes likes',
      }),
    );
    await expect(
      createRoadmapLikeHandler({ like, unlike })({ item_id: itemId }, ctx),
    ).rejects.toThrow(/ROADMAP_ITEM_CLOSED: This item was already launched/);
  });
});
