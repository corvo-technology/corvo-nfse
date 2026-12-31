import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  IRoadmapRepository,
  type RoadmapItemRow,
  type RoadmapStatus,
} from '../domain/roadmap';
import { RoadmapNotifier } from './roadmap.notifier';
import { suggestionText } from './roadmap-text';

/** What every screen may see of an item. No author, no tenant, no ids of people. */
export interface RoadmapItemView {
  id: string;
  status: 'idea' | 'planned' | 'in_progress' | 'launched';
  titlePt: string;
  descriptionPt: string;
  titleEn: string | null;
  descriptionEn: string | null;
  likes: number;
  launchedAt: string | null;
}

export type MemberRoadmapItem = RoadmapItemView & { likedByMe: boolean };

export interface MySuggestion {
  id: string;
  title: string;
  status: RoadmapStatus;
  createdAt: string;
}

/** The only statuses that leave the admin. */
export const PUBLIC_STATUSES = [
  'idea',
  'planned',
  'in_progress',
  'launched',
] as const satisfies RoadmapStatus[];
const LIKEABLE: RoadmapStatus[] = ['idea', 'planned', 'in_progress'];

export const MAX_PENDING_PER_USER = 5;
export const MAX_SUGGESTIONS_PER_DAY = 10;
const DAY_MS = 86_400_000;

export function toView(row: RoadmapItemRow): RoadmapItemView {
  return {
    id: row.id,
    status: row.status as RoadmapItemView['status'],
    titlePt: row.titlePt,
    descriptionPt: row.descriptionPt,
    titleEn: row.titleEn,
    descriptionEn: row.descriptionEn,
    likes: row.likes,
    launchedAt: row.launchedAt,
  };
}

@Injectable()
export class RoadmapService {
  private readonly logger = new Logger(RoadmapService.name);

  constructor(
    private readonly repository: IRoadmapRepository,
    private readonly notifier: RoadmapNotifier,
  ) {}

  async publicItems(): Promise<RoadmapItemView[]> {
    const rows = await this.repository.listByStatus([...PUBLIC_STATUSES]);
    return rows.map(toView);
  }

  async board(
    authUserId: string,
  ): Promise<{ items: MemberRoadmapItem[]; mySuggestions: MySuggestion[] }> {
    const rows = await this.repository.listByStatus([...PUBLIC_STATUSES]);
    const [liked, mine] = await Promise.all([
      this.repository.likedItemIds(
        authUserId,
        rows.map((r) => r.id),
      ),
      // Only the rows this person wrote: another person's suggestion never comes through here.
      this.repository.suggestionsBy(authUserId),
    ]);
    return {
      items: rows.map((row) => ({
        ...toView(row),
        likedByMe: liked.has(row.id),
      })),
      mySuggestions: mine.map((row) => ({
        id: row.id,
        title: row.titlePt,
        status: row.status,
        createdAt: row.createdAt,
      })),
    };
  }

  /** `pending`, `declined` and `archived` do not exist for members (404); a `launched` one is closed (409). */
  private async likeable(id: string): Promise<RoadmapItemRow> {
    const item = await this.repository.find(id);
    if (!item || !PUBLIC_STATUSES.includes(item.status as never))
      throw new NotFoundException({
        code: 'ROADMAP_ITEM_NOT_FOUND',
        message: 'Roadmap item not found',
      });
    if (!LIKEABLE.includes(item.status))
      throw new ConflictException({
        code: 'ROADMAP_ITEM_CLOSED',
        message: 'This item was already launched and no longer takes likes',
      });
    return item;
  }

  async like(
    itemId: string,
    authUserId: string,
    tenantId: string,
  ): Promise<{ likes: number; likedByMe: true }> {
    await this.likeable(itemId);
    await this.repository.like(itemId, authUserId, tenantId);
    return { likes: await this.repository.countLikes(itemId), likedByMe: true };
  }

  async unlike(
    itemId: string,
    authUserId: string,
  ): Promise<{ likes: number; likedByMe: false }> {
    await this.likeable(itemId);
    await this.repository.unlike(itemId, authUserId);
    return {
      likes: await this.repository.countLikes(itemId),
      likedByMe: false,
    };
  }

  /** A suggestion is always stored in Portuguese fields, whatever language it was written in. */
  async suggest(
    authUserId: string,
    tenantId: string,
    input: { title: unknown; description: unknown },
  ): Promise<MySuggestion> {
    const text = suggestionText(input);
    const [pending, lastDay] = await Promise.all([
      this.repository.countPendingBy(authUserId),
      this.repository.countSuggestedSince(
        authUserId,
        new Date(Date.now() - DAY_MS),
      ),
    ]);
    if (pending >= MAX_PENDING_PER_USER || lastDay >= MAX_SUGGESTIONS_PER_DAY)
      throw new ConflictException({
        code: 'ROADMAP_SUGGESTION_LIMIT',
        message:
          pending >= MAX_PENDING_PER_USER
            ? `You already have ${MAX_PENDING_PER_USER} suggestions waiting for review`
            : `You can send up to ${MAX_SUGGESTIONS_PER_DAY} suggestions per day`,
      });
    const item = await this.repository.insert({
      status: 'pending',
      titlePt: text.title,
      descriptionPt: text.description,
      suggestedByAuthUserId: authUserId,
      suggestedByTenantId: tenantId,
    });
    try {
      await this.notifier.suggestionCreated({
        id: item.id,
        title: text.title,
        description: text.description,
      });
    } catch (error: unknown) {
      // The suggestion is saved; a failed notice must not turn into an error for the customer.
      this.logger.error({ event: 'roadmap_notifier_failed', err: error });
    }
    return {
      id: item.id,
      title: item.titlePt,
      status: 'pending',
      createdAt: item.createdAt,
    };
  }
}
