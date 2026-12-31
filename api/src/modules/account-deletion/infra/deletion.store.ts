import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import {
  runAsSystem,
  runWithoutDatabaseScope,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { ownedWorkspaceSql } from '@/modules/auth/domain/workspace-owner';

export type DeletionScope = 'workspace' | 'account';
export type NoticeKind = 'requested' | 'reminder' | 'completed';

export type WorkspaceDeletionState = {
  id: string;
  name: string | null;
  ownerUserId: string | null;
  requestedBy: string | null;
  scheduledAt: Date | null;
  scope: DeletionScope | null;
  startedAt: Date | null;
};

export type Person = {
  id: string;
  email: string;
  scheduledAt: Date | null;
};

export type PendingNotice = Omit<Notice, 'subjectId'> & { id: string };

export type Notice = {
  subjectId: string;
  kind: NoticeKind;
  target: DeletionScope;
  email: string;
  workspaceName: string | null;
  scheduledAt: Date;
};

/** `UPDATE/DELETE ... RETURNING` answers `[rows, count]` on PostgreSQL; a SELECT answers rows. */
export const returned = <T>(result: unknown): T[] =>
  (Array.isArray(result) && Array.isArray(result[0])
    ? result[0]
    : result) as T[];

/**
 * The SQL of workspace and account deletion. Every method that takes an `EntityManager` must run
 * inside `inTenant` or `asSystem`, which give the transaction its row-level security scope.
 */
@Injectable()
export class DeletionStore {
  readonly schema: string;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    const options = dataSource.options;
    this.schema = dataSource.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  table(name: string): string {
    return `${this.schema}.${name}`;
  }

  /** One transaction that sees a single workspace, whatever the caller's scope is. */
  inTenant<T>(
    tenantId: string,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return runWithoutDatabaseScope(() =>
      runWithTenant(tenantId, () => this.dataSource.transaction(work)),
    );
  }

  /** For what belongs to a person rather than to a workspace. */
  asSystem<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return runAsSystem('account-deletion', () =>
      this.dataSource.transaction(work),
    );
  }

  async workspace(
    manager: EntityManager,
    tenantId: string,
    lock = false,
  ): Promise<WorkspaceDeletionState | null> {
    const rows = await manager.query<WorkspaceDeletionState[]>(
      `SELECT id, name, owner_user_id AS "ownerUserId", deletion_requested_by AS "requestedBy",
              deletion_scheduled_at AS "scheduledAt", deletion_scope AS scope, deletion_started_at AS "startedAt"
         FROM ${this.table('tenants')} WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
      [tenantId],
    );
    return rows[0] ?? null;
  }

  async person(manager: EntityManager, userId: string): Promise<Person | null> {
    const rows = await manager.query<Person[]>(
      `SELECT id, email, deletion_scheduled_at AS "scheduledAt" FROM ${this.table('auth_users')} WHERE id = $1`,
      [userId],
    );
    return rows[0] ?? null;
  }

  async ownedWorkspaces(
    userId: string,
  ): Promise<Array<{ id: string; name: string | null }>> {
    return this.asSystem((manager) =>
      manager.query(
        `SELECT t.id, t.name FROM ${this.table('tenants')} t
          WHERE ${ownedWorkspaceSql('t', { id: 'id', owner: 'owner_user_id' }, '$1')}
          ORDER BY t.created_at`,
        [userId],
      ),
    );
  }

  /** The workspaces that spend this one's plan. */
  async sharedWorkspaceIds(payerId: string): Promise<string[]> {
    const rows = await this.asSystem((manager) =>
      manager.query<{ id: string }[]>(
        `SELECT id FROM ${this.table('tenants')} WHERE billing_tenant_id = $1`,
        [payerId],
      ),
    );
    return rows.map((row) => row.id);
  }

  /**
   * The same check inside a workspace's transaction, after its row was updated: a creation that
   * locked the row first has committed by then, and a later one sees the deletion request.
   */
  async paysForOthers(
    manager: EntityManager,
    payerId: string,
  ): Promise<boolean> {
    const system = (value: 'on' | 'off') =>
      manager.query("SELECT set_config('app.system_context', $1, true)", [
        value,
      ]);
    await system('on');
    const rows = await manager.query<unknown[]>(
      `SELECT 1 FROM ${this.table('tenants')} WHERE billing_tenant_id = $1 LIMIT 1`,
      [payerId],
    );
    await system('off');
    return rows.length > 0;
  }

  async memberWorkspaceIds(userId: string): Promise<string[]> {
    const rows = await this.asSystem((manager) =>
      manager.query<{ tenant_id: string }[]>(
        `SELECT tenant_id FROM ${this.table('tenant_memberships')} WHERE auth_user_id = $1`,
        [userId],
      ),
    );
    return rows.map((row) => row.tenant_id);
  }

  /** One per subject, kind and deadline: asking twice sends once. */
  async addNotice(manager: EntityManager, notice: Notice): Promise<void> {
    await manager.query(
      `INSERT INTO ${this.table('deletion_notices')}
         (dedupe_key, subject_id, kind, target, email, workspace_name, scheduled_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        `${notice.kind}:${notice.subjectId}:${notice.scheduledAt.getTime()}`,
        notice.subjectId,
        notice.kind,
        notice.target,
        notice.email,
        notice.workspaceName,
        notice.scheduledAt,
      ],
    );
  }

  /** After an undo, nothing that was not sent yet may still go out. */
  async dropUnsentNotices(
    manager: EntityManager,
    subjectId: string,
  ): Promise<void> {
    await manager.query(
      `DELETE FROM ${this.table('deletion_notices')} WHERE subject_id = $1 AND sent_at IS NULL`,
      [subjectId],
    );
  }

  /** Notices still to be queued, oldest first. */
  pendingNotices(): Promise<PendingNotice[]> {
    return this.dataSource.query(
      `SELECT id, kind, target, email, workspace_name AS "workspaceName", scheduled_at AS "scheduledAt"
         FROM ${this.table('deletion_notices')} WHERE sent_at IS NULL ORDER BY created_at LIMIT 500`,
    );
  }

  /** True only for the one caller that may send it. */
  async claimNotice(id: string): Promise<boolean> {
    const rows = returned(
      await this.dataSource.query(
        `UPDATE ${this.table('deletion_notices')} SET sent_at = now() WHERE id = $1 AND sent_at IS NULL RETURNING id`,
        [id],
      ),
    );
    return rows.length > 0;
  }

  /** The row stays to refuse a repeat, without the address or the name. */
  async eraseNotice(id: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE ${this.table('deletion_notices')} SET email = NULL, workspace_name = NULL WHERE id = $1`,
      [id],
    );
  }

  async releaseNotice(id: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE ${this.table('deletion_notices')} SET sent_at = NULL WHERE id = $1`,
      [id],
    );
  }
}
