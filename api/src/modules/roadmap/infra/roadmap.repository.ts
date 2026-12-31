import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runWithoutDatabaseScope } from '@/infra/persistence/typeorm/tenant-context.storage';
import { PAID_SLUGS } from '@/modules/platform-admin/infra/read/platform-business.read-repository';
import { schemaQualifier } from '@/modules/platform-admin/infra/read/schema-qualifier';
import {
  IRoadmapRepository,
  type AdminRoadmapRow,
  type NewRoadmapItem,
  type RoadmapItemPatch,
  type RoadmapItemRow,
  type RoadmapStatus,
} from '../domain/roadmap';

interface Row {
  id: string;
  status: RoadmapStatus;
  title_pt: string;
  description_pt: string;
  title_en: string | null;
  description_en: string | null;
  launched_at: string | null;
  created_at: string;
  updated_at: string;
  suggested_by_auth_user_id: string | null;
  suggested_by_tenant_id: string | null;
  likes: string | number;
  workspaces?: string | number;
  paying_workspaces?: string | number;
}

const toRow = (r: Row): RoadmapItemRow => ({
  id: r.id,
  status: r.status,
  titlePt: r.title_pt,
  descriptionPt: r.description_pt,
  titleEn: r.title_en,
  descriptionEn: r.description_en,
  launchedAt: r.launched_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  suggestedByAuthUserId: r.suggested_by_auth_user_id,
  suggestedByTenantId: r.suggested_by_tenant_id,
  likes: Number(r.likes),
});

/** Columns of an item (alias `i`) as the API sees them: dates as ISO-8601 text, likes counted. */
const ITEM_COLUMNS = `i.id, i.status, i.title_pt, i.description_pt, i.title_en, i.description_en,
  to_char(i.launched_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS launched_at,
  to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
  to_char(i.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
  i.suggested_by_auth_user_id, i.suggested_by_tenant_id`;

/** Open columns: most liked first (older first on a tie). Launched: the latest first. */
const ORDER = `ORDER BY CASE WHEN i.status = 'launched' THEN 1 ELSE 0 END,
  CASE WHEN i.status = 'launched' THEN i.launched_at END DESC NULLS LAST,
  likes DESC, i.created_at ASC, i.id ASC`;

/**
 * The roadmap, in Postgres (platform tables `roadmap_items` and `roadmap_likes`: no tenant, no RLS,
 * no foreign keys). Raw SQL, outside any tenant scope, like `IbptRateCache`.
 */
@Injectable()
export class RoadmapRepository implements IRoadmapRepository {
  private readonly items: string;
  private readonly likesTable: string;
  private readonly t: (table: string) => string;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    this.t = schemaQualifier(dataSource);
    this.items = this.t('roadmap_items');
    this.likesTable = this.t('roadmap_likes');
  }

  private query<R>(sql: string, params: readonly unknown[] = []): Promise<R[]> {
    return runWithoutDatabaseScope(() =>
      this.dataSource.query<R[]>(sql, [...params]),
    );
  }

  private readonly likeCount = (): string =>
    `(SELECT count(*) FROM ${this.likesTable} l WHERE l.item_id = i.id) AS likes`;

  async listByStatus(statuses: RoadmapStatus[]): Promise<RoadmapItemRow[]> {
    const rows = await this.query<Row>(
      `SELECT ${ITEM_COLUMNS}, ${this.likeCount()}
         FROM ${this.items} i WHERE i.status = ANY($1::text[]) ${ORDER}`,
      [statuses],
    );
    return rows.map(toRow);
  }

  async likedItemIds(
    authUserId: string,
    itemIds: string[],
  ): Promise<Set<string>> {
    if (itemIds.length === 0) return new Set();
    const rows = await this.query<{ item_id: string }>(
      `SELECT item_id FROM ${this.likesTable} WHERE auth_user_id = $1 AND item_id = ANY($2::uuid[])`,
      [authUserId, itemIds],
    );
    return new Set(rows.map((r) => r.item_id));
  }

  async find(id: string): Promise<RoadmapItemRow | null> {
    const rows = await this.query<Row>(
      `SELECT ${ITEM_COLUMNS}, ${this.likeCount()} FROM ${this.items} i WHERE i.id = $1`,
      [id],
    );
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** Idempotent: a second like of the same person changes nothing (and keeps the first workspace). */
  async like(
    itemId: string,
    authUserId: string,
    tenantId: string,
  ): Promise<void> {
    await this.query(
      `INSERT INTO ${this.likesTable} (item_id, auth_user_id, tenant_id) VALUES ($1, $2, $3)
       ON CONFLICT (item_id, auth_user_id) DO NOTHING`,
      [itemId, authUserId, tenantId],
    );
  }

  async unlike(itemId: string, authUserId: string): Promise<void> {
    await this.query(
      `DELETE FROM ${this.likesTable} WHERE item_id = $1 AND auth_user_id = $2`,
      [itemId, authUserId],
    );
  }

  async countLikes(itemId: string): Promise<number> {
    const rows = await this.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${this.likesTable} WHERE item_id = $1`,
      [itemId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** What one person suggested, newest first. Never reads another person's suggestions. */
  async suggestionsBy(authUserId: string): Promise<RoadmapItemRow[]> {
    const rows = await this.query<Row>(
      `SELECT ${ITEM_COLUMNS}, 0 AS likes FROM ${this.items} i
        WHERE i.suggested_by_auth_user_id = $1 ORDER BY i.created_at DESC, i.id`,
      [authUserId],
    );
    return rows.map(toRow);
  }

  async countPendingBy(authUserId: string): Promise<number> {
    const rows = await this.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${this.items}
        WHERE suggested_by_auth_user_id = $1 AND status = 'pending'`,
      [authUserId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  async countSuggestedSince(authUserId: string, since: Date): Promise<number> {
    const rows = await this.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${this.items}
        WHERE suggested_by_auth_user_id = $1 AND created_at >= $2`,
      [authUserId, since],
    );
    return Number(rows[0]?.n ?? 0);
  }

  async insert(item: NewRoadmapItem): Promise<RoadmapItemRow> {
    const rows = await this.query<{ id: string }>(
      `INSERT INTO ${this.items}
         (status, title_pt, description_pt, title_en, description_en, launched_at,
          suggested_by_auth_user_id, suggested_by_tenant_id)
       VALUES ($1::text, $2, $3, $4, $5, CASE WHEN $1::text = 'launched' THEN now() END, $6, $7)
       RETURNING id`,
      [
        item.status,
        item.titlePt,
        item.descriptionPt,
        item.titleEn ?? null,
        item.descriptionEn ?? null,
        item.suggestedByAuthUserId ?? null,
        item.suggestedByTenantId ?? null,
      ],
    );
    return (await this.find(rows[0].id))!;
  }

  /**
   * Partial update. `launched_at` is owned here: it gets now() when the item enters `launched` and
   * goes back to null when it leaves (an update that keeps `launched` keeps the original date).
   * Archiving keeps the date, and coming back from `archived` to `launched` reuses it.
   */
  async update(
    id: string,
    patch: RoadmapItemPatch,
  ): Promise<RoadmapItemRow | null> {
    const sets: string[] = [];
    const params: unknown[] = [id];
    const set = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (patch.titlePt !== undefined) set('title_pt', patch.titlePt);
    if (patch.descriptionPt !== undefined)
      set('description_pt', patch.descriptionPt);
    if (patch.titleEn !== undefined) set('title_en', patch.titleEn);
    if (patch.descriptionEn !== undefined)
      set('description_en', patch.descriptionEn);
    if (patch.status !== undefined) {
      params.push(patch.status);
      const p = `$${params.length}::text`;
      sets.push(`status = ${p}`);
      sets.push(
        `launched_at = CASE WHEN ${p} = 'archived' THEN launched_at
                           WHEN ${p} <> 'launched' THEN NULL
                           WHEN status = 'launched' THEN launched_at
                           WHEN status = 'archived' THEN COALESCE(launched_at, now())
                           ELSE now() END`,
      );
    }
    sets.push('updated_at = now()');
    const rows = await this.query<{ id: string }>(
      `UPDATE ${this.items} SET ${sets.join(', ')} WHERE id = $1 RETURNING id`,
      params,
    );
    return rows[0] ? this.find(id) : null;
  }

  /** Only an item nobody liked can go. The check and the delete share one transaction and row lock. */
  async remove(id: string): Promise<'removed' | 'has_likes' | 'not_found'> {
    return runWithoutDatabaseScope(() =>
      this.dataSource.transaction(async (manager) => {
        const locked = await manager.query<unknown[]>(
          `SELECT id FROM ${this.items} WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (locked.length === 0) return 'not_found' as const;
        const likes = await manager.query<unknown[]>(
          `SELECT 1 FROM ${this.likesTable} WHERE item_id = $1 LIMIT 1`,
          [id],
        );
        if (likes.length > 0) return 'has_likes' as const;
        await manager.query(`DELETE FROM ${this.items} WHERE id = $1`, [id]);
        return 'removed' as const;
      }),
    );
  }

  /**
   * Every item, for the owner. `workspaces` = distinct workspaces among the likes; `payingWorkspaces` =
   * those with a paid plan, active status and `paid_until` in the future, decided now (the same rule as
   * the admin's active subscribers). A one-off credit purchase does not count.
   */
  async adminList(now: Date = new Date()): Promise<AdminRoadmapRow[]> {
    const rows = await this.query<Row>(
      `SELECT ${ITEM_COLUMNS}, ${this.likeCount()},
         (SELECT count(DISTINCT l.tenant_id) FROM ${this.likesTable} l WHERE l.item_id = i.id) AS workspaces,
         (SELECT count(DISTINCT l.tenant_id)
            FROM ${this.likesTable} l
            JOIN ${this.t('tenants')} tn ON tn.id = l.tenant_id
            JOIN ${this.t('plans')} p ON p.id = tn.plan_id
            JOIN ${this.t('tenant_billing')} b ON b.tenant_id = tn.id
           WHERE l.item_id = i.id AND b.stripe_status = 'active' AND b.paid_until > $1
             AND p.slug = ANY($2::text[])) AS paying_workspaces
         FROM ${this.items} i
        ORDER BY i.created_at DESC, i.id`,
      [now, [...PAID_SLUGS]],
    );
    return rows.map((r) => ({
      ...toRow(r),
      workspaces: Number(r.workspaces),
      payingWorkspaces: Number(r.paying_workspaces),
    }));
  }
}
