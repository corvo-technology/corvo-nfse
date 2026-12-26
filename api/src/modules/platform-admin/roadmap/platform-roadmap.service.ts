import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ownerText } from '@/modules/roadmap/application/roadmap-text';
import {
  IRoadmapRepository,
  type AdminRoadmapRow,
  type RoadmapItemPatch,
  type RoadmapStatus,
} from '@/modules/roadmap/domain/roadmap';
import { PlatformAdminAuditRepository } from '../infra/platform-admin-audit.repository';
import type { PlatformRoadmapItem } from '../platform-admin.contract';
import type { PlatformAdminActor } from '../platform-admin.guard';

const notFound = () =>
  new NotFoundException({
    code: 'ROADMAP_ITEM_NOT_FOUND',
    message: 'Roadmap item not found',
  });

function toItem(row: AdminRoadmapRow): PlatformRoadmapItem {
  return {
    id: row.id,
    status: row.status,
    titlePt: row.titlePt,
    descriptionPt: row.descriptionPt,
    titleEn: row.titleEn,
    descriptionEn: row.descriptionEn,
    likes: row.likes,
    workspaces: row.workspaces,
    payingWorkspaces: row.payingWorkspaces,
    suggested: row.suggestedByAuthUserId !== null,
    launchedAt: row.launchedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface CreateRoadmapInput {
  status: RoadmapStatus;
  titlePt: string;
  descriptionPt: string;
  titleEn?: string | null;
  descriptionEn?: string | null;
}

/** Moderation of the roadmap by the platform owner. Every write leaves an audit event (ids and status, no text). */
@Injectable()
export class PlatformRoadmapService {
  constructor(
    private readonly repository: IRoadmapRepository,
    private readonly audit: PlatformAdminAuditRepository,
  ) {}

  async list(): Promise<PlatformRoadmapItem[]> {
    return (await this.repository.adminList()).map(toItem);
  }

  private async one(id: string): Promise<PlatformRoadmapItem> {
    const row = (await this.repository.adminList()).find((r) => r.id === id);
    if (!row) throw notFound();
    return toItem(row);
  }

  async create(
    actor: PlatformAdminActor,
    input: CreateRoadmapInput,
  ): Promise<PlatformRoadmapItem> {
    const text = ownerText(input, { requirePt: true });
    const created = await this.repository.insert({
      status: input.status,
      titlePt: text.titlePt!,
      descriptionPt: text.descriptionPt!,
      titleEn: text.titleEn ?? null,
      descriptionEn: text.descriptionEn ?? null,
    });
    await this.record(
      actor,
      'roadmap.create',
      created.id,
      null,
      created.status,
    );
    return this.one(created.id);
  }

  async update(
    actor: PlatformAdminActor,
    id: string,
    input: Partial<CreateRoadmapInput>,
  ): Promise<PlatformRoadmapItem> {
    const before = await this.repository.find(id);
    if (!before) throw notFound();
    const patch: RoadmapItemPatch = {
      ...ownerText(input, { requirePt: false }),
      ...(input.status !== undefined ? { status: input.status } : {}),
    };
    const updated = await this.repository.update(id, patch);
    if (!updated) throw notFound();
    await this.record(
      actor,
      'roadmap.update',
      id,
      before.status,
      updated.status,
    );
    return this.one(id);
  }

  async remove(actor: PlatformAdminActor, id: string): Promise<void> {
    const before = await this.repository.find(id);
    const result = await this.repository.remove(id);
    if (result === 'not_found') throw notFound();
    if (result === 'has_likes')
      throw new ConflictException({
        code: 'ROADMAP_ITEM_HAS_LIKES',
        message:
          'An item with likes cannot be deleted; decline or move it instead',
      });
    await this.record(
      actor,
      'roadmap.delete',
      id,
      before?.status ?? null,
      null,
    );
  }

  private async record(
    actor: PlatformAdminActor,
    action: 'roadmap.create' | 'roadmap.update' | 'roadmap.delete',
    itemId: string,
    statusBefore: RoadmapStatus | null,
    statusAfter: RoadmapStatus | null,
  ): Promise<void> {
    await this.audit.insert({
      actorUserId: actor.authUserId,
      actorEmail: actor.email,
      action,
      payload: { itemId, statusBefore, statusAfter },
      success: true,
      ipHash: actor.ipHash,
    });
  }
}
