import { HttpException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import type {
  MemberRoadmapItem,
  MySuggestion,
  RoadmapService,
} from '@/modules/roadmap/application/roadmap.service';
import {
  DESCRIPTION_MAX,
  DESCRIPTION_MIN,
  TITLE_MAX,
  TITLE_MIN,
} from '@/modules/roadmap/application/roadmap-text';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

export class RoadmapSuggestInput {
  @IsString() @MinLength(TITLE_MIN) @MaxLength(TITLE_MAX) title!: string;
  @IsString()
  @MinLength(DESCRIPTION_MIN)
  @MaxLength(DESCRIPTION_MAX)
  description!: string;
}

export class RoadmapLikeInput {
  @IsUUID() item_id!: string;
  @IsOptional() @IsBoolean() liked?: boolean;
}

export const ROADMAP_LIST_TOOL = {
  name: 'roadmap_list',
  description:
    'List the Corvo product roadmap: the features that are ideas, planned, in progress or already launched, with the number of likes and whether the person already liked each one, plus the suggestions the person sent (my_suggestions, with their status: pending means waiting for the Corvo team). Titles and descriptions come in Portuguese (title, description) and, when available, English (title_en, description_en).',
  inputSchema: { type: 'object', properties: {} },
} as const;

export const ROADMAP_SUGGEST_TOOL = {
  name: 'roadmap_suggest',
  description:
    'Suggest a new feature for Corvo. The suggestion stays "in review" (status pending) until the Corvo team approves it; only then do other customers see it. Before suggesting, run roadmap_list: if a similar item already exists, prefer roadmap_like. Ask the person for the title and the description instead of making them up. Plain text only. Limits: up to 5 suggestions waiting for review and 10 per day.',
  inputSchema: {
    type: 'object',
    properties: {
      title: {
        type: 'string',
        minLength: TITLE_MIN,
        maxLength: TITLE_MAX,
        description: 'Short name of the feature (3 to 80 characters)',
      },
      description: {
        type: 'string',
        minLength: DESCRIPTION_MIN,
        maxLength: DESCRIPTION_MAX,
        description: 'What it should do and why (10 to 1000 characters)',
      },
    },
    required: ['title', 'description'],
  },
} as const;

export const ROADMAP_LIKE_TOOL = {
  name: 'roadmap_like',
  description:
    'Like (or, with liked false, remove the like from) a roadmap item to tell the Corvo team it matters. Only items that are idea, planned or in_progress take likes; a launched item is closed. Get the item_id from roadmap_list.',
  inputSchema: {
    type: 'object',
    properties: {
      item_id: { type: 'string', description: 'UUID of the roadmap item' },
      liked: {
        type: 'boolean',
        description: 'true likes (default), false removes the like',
      },
    },
    required: ['item_id'],
  },
} as const;

type Member = { authUserId: string; tenantId: string };

function member(ctx: AuthContext): Member {
  if (!ctx.authUserId)
    throw new McpToolError('The roadmap is only for people signed in to Corvo');
  if (!ctx.activeTenantId)
    throw new McpToolError('Choose a workspace to use the roadmap');
  return { authUserId: ctx.authUserId, tenantId: ctx.activeTenantId };
}

/** The code and the 422 details of an HTTP error, as short sentences. */
function describeHttpError(error: HttpException): string {
  const body = error.getResponse();
  if (typeof body !== 'object' || body === null) return error.message;
  const { code, details } = body as { code?: unknown; details?: unknown };
  const parts: string[] = [];
  if (typeof code === 'string') parts.push(`${code}: ${error.message}`);
  if (Array.isArray(details))
    for (const issue of details as Array<{ message?: unknown }>)
      if (typeof issue?.message === 'string') parts.push(issue.message);
  return parts.length > 0 ? parts.join('; ') : error.message;
}

/** Turns the service's HTTP errors into a sentence the agent can read (with the 422 details). */
async function readable<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error: unknown) {
    if (!(error instanceof HttpException) || error.getStatus() === 500)
      throw error;
    throw new McpToolError(describeHttpError(error));
  }
}

function itemView(item: MemberRoadmapItem) {
  return {
    id: item.id,
    status: item.status,
    title: item.titlePt,
    description: item.descriptionPt,
    ...(item.titleEn ? { title_en: item.titleEn } : {}),
    ...(item.descriptionEn ? { description_en: item.descriptionEn } : {}),
    likes: item.likes,
    liked_by_me: item.likedByMe,
    launched_at: item.launchedAt,
  };
}

function suggestionView(suggestion: MySuggestion) {
  return {
    id: suggestion.id,
    title: suggestion.title,
    status: suggestion.status,
    created_at: suggestion.createdAt,
  };
}

export function createRoadmapListHandler(
  roadmap: Pick<RoadmapService, 'board'>,
) {
  return async function roadmapListHandler(
    _rawParams: unknown,
    ctx: AuthContext,
  ) {
    const { authUserId } = member(ctx);
    const board = await roadmap.board(authUserId);
    return {
      items: board.items.map(itemView),
      my_suggestions: board.mySuggestions.map(suggestionView),
    };
  };
}

export function createRoadmapSuggestHandler(
  roadmap: Pick<RoadmapService, 'suggest'>,
) {
  return async function roadmapSuggestHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      RoadmapSuggestInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    if (typeof params.title === 'string') params.title = params.title.trim();
    if (typeof params.description === 'string')
      params.description = params.description.trim();
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const { authUserId, tenantId } = member(ctx);
    const created = await readable(() =>
      roadmap.suggest(authUserId, tenantId, {
        title: params.title,
        description: params.description,
      }),
    );
    return suggestionView(created);
  };
}

export function createRoadmapLikeHandler(
  roadmap: Pick<RoadmapService, 'like' | 'unlike'>,
) {
  return async function roadmapLikeHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      RoadmapLikeInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const { authUserId, tenantId } = member(ctx);
    const result = await readable<{ likes: number; likedByMe: boolean }>(() =>
      params.liked === false
        ? roadmap.unlike(params.item_id, authUserId)
        : roadmap.like(params.item_id, authUserId, tenantId),
    );
    return { likes: result.likes, liked_by_me: result.likedByMe };
  };
}
