export type RoadmapStatus =
  | 'pending'
  | 'idea'
  | 'planned'
  | 'in_progress'
  | 'launched'
  | 'declined'
  | 'archived';

export interface RoadmapItemRow {
  id: string;
  status: RoadmapStatus;
  titlePt: string;
  descriptionPt: string;
  titleEn: string | null;
  descriptionEn: string | null;
  launchedAt: string | null;
  createdAt: string;
  updatedAt: string;
  suggestedByAuthUserId: string | null;
  suggestedByTenantId: string | null;
  likes: number;
}

export type AdminRoadmapRow = RoadmapItemRow & {
  workspaces: number;
  payingWorkspaces: number;
};

export interface NewRoadmapItem {
  status: RoadmapStatus;
  titlePt: string;
  descriptionPt: string;
  titleEn?: string | null;
  descriptionEn?: string | null;
  suggestedByAuthUserId?: string | null;
  suggestedByTenantId?: string | null;
}

export type RoadmapItemPatch = Partial<
  Pick<
    NewRoadmapItem,
    'status' | 'titlePt' | 'descriptionPt' | 'titleEn' | 'descriptionEn'
  >
>;

/** The persistence contract of the roadmap (implemented with raw SQL in `RoadmapRepository`). */
export abstract class IRoadmapRepository {
  /** Already sorted: open items by likes (desc) then creation (asc); `launched` by launch date (desc). */
  abstract listByStatus(statuses: RoadmapStatus[]): Promise<RoadmapItemRow[]>;
  abstract likedItemIds(
    authUserId: string,
    itemIds: string[],
  ): Promise<Set<string>>;
  abstract find(id: string): Promise<RoadmapItemRow | null>;
  /** Idempotent. */
  abstract like(
    itemId: string,
    authUserId: string,
    tenantId: string,
  ): Promise<void>;
  abstract unlike(itemId: string, authUserId: string): Promise<void>;
  abstract countLikes(itemId: string): Promise<number>;
  abstract suggestionsBy(authUserId: string): Promise<RoadmapItemRow[]>;
  abstract countPendingBy(authUserId: string): Promise<number>;
  abstract countSuggestedSince(
    authUserId: string,
    since: Date,
  ): Promise<number>;
  abstract insert(item: NewRoadmapItem): Promise<RoadmapItemRow>;
  abstract update(
    id: string,
    patch: RoadmapItemPatch,
  ): Promise<RoadmapItemRow | null>;
  abstract remove(id: string): Promise<'removed' | 'has_likes' | 'not_found'>;
  abstract adminList(now?: Date): Promise<AdminRoadmapRow[]>;
}
