import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import {
  DOCUMENT_STORAGE,
  type IDocumentStorage,
} from '@/infra/storage/domain/document-storage';
import {
  normalizeEmailKey,
  hashedEmailKey,
} from '@/modules/auth/domain/email-key';
import { workspaceOwnerId } from '@/modules/auth/domain/workspace-owner';
import { PURGED_TENANT_TABLES } from '../domain/tenant-tables';
import { DeletionStore, returned } from '../infra/deletion.store';
import { DeletionBilling } from './deletion-billing';
import { DeletionNotifier } from './deletion-notifier';
import { WorkspaceMarker } from './workspace-marker';

const DAY_MS = 86_400_000;
export const REMINDER_DAYS = 3;

/**
 * The daily run: completes account requests, stops charges, warns three days before and erases what
 * is due. Every step can be repeated, so a failure is simply tried again the next day.
 */
@Injectable()
export class DeletionJobService {
  private readonly logger = new Logger(DeletionJobService.name);

  constructor(
    private readonly store: DeletionStore,
    private readonly discovery: TenantWorkDiscovery,
    private readonly billing: DeletionBilling,
    private readonly marker: WorkspaceMarker,
    private readonly notifier: DeletionNotifier,
    @Inject(DOCUMENT_STORAGE) private readonly storage: IDocumentStorage,
    private readonly config: ConfigService,
  ) {}

  async run(now = new Date()): Promise<void> {
    await this.completeAccountRequests(now);
    await this.discovery.visit('workspace-deletion', (tenantId) =>
      this.safely('workspace', tenantId, () => this.handle(tenantId, now)),
    );
    for (const userId of await this.accountIds(now, 'reminder'))
      await this.safely('account', userId, () => this.remindAccount(userId));
    for (const userId of await this.accountIds(now, 'due'))
      await this.safely('account', userId, () =>
        this.purgeAccount(userId, now),
      );
    await this.notifier.flush();
  }

  /**
   * Erases one workspace whose deadline passed. Files go first: the database keeps the workspace
   * until every one of them is gone.
   */
  async purgeWorkspace(tenantId: string, now = new Date()): Promise<boolean> {
    const t = (name: string) => this.store.table(name);
    // A payer is only marked along with its shared workspaces (an account deletion), and can only
    // be erased after them: nothing of it is touched while one is left.
    for (const shared of await this.store.sharedWorkspaceIds(tenantId))
      await this.purgeWorkspace(shared, now);
    if ((await this.store.sharedWorkspaceIds(tenantId)).length > 0)
      return false;
    // Taking it closes the way back: an undo and this update cannot both succeed.
    const taken = await this.store.inTenant(tenantId, async (manager) =>
      returned(
        await manager.query(
          `UPDATE ${t('tenants')} w SET deletion_started_at = COALESCE(deletion_started_at, $2)
            WHERE w.id = $1 AND w.deletion_scheduled_at <= $2
              AND (w.deletion_scope <> 'account' OR EXISTS (
                SELECT 1 FROM ${t('auth_users')} u
                 WHERE u.id = w.deletion_requested_by AND u.deletion_scheduled_at IS NOT NULL))
            RETURNING w.id`,
          [tenantId, now],
        ),
      ),
    );
    if (taken.length === 0) return false;

    await this.billing.end(tenantId);
    const files = await this.storage.deleteWorkspaceFiles(tenantId);

    const erased = await this.store.inTenant(tenantId, async (manager) => {
      const workspace = await this.store.workspace(manager, tenantId, true);
      if (
        !workspace?.scheduledAt ||
        !workspace.startedAt ||
        workspace.scheduledAt > now
      )
        return false;
      const run = (sql: string) => manager.query(sql, [tenantId]);
      if (workspace.scope === 'workspace') {
        const owner = await this.store.person(
          manager,
          workspaceOwnerId(workspace),
        );
        if (owner)
          await this.store.addNotice(manager, {
            subjectId: tenantId,
            kind: 'completed',
            target: 'workspace',
            email: owner.email,
            workspaceName: workspace.name,
            scheduledAt: workspace.scheduledAt,
          });
      }
      await run(
        `INSERT INTO ${t('retained_payments')}
           (id, tenant_id, provider, provider_ref, kind, plan_slug, cycle, units, amount_cents,
            paid_cents, refunded_cents, status, paid_at, created_at)
         SELECT id, tenant_id, provider, provider_ref, kind, plan_slug, cycle, units, amount_cents,
                paid_cents, refunded_cents, status, paid_at, created_at
           FROM ${t('payment_intents')} WHERE tenant_id = $1 AND paid_at IS NOT NULL
         ON CONFLICT (id) DO NOTHING`,
      );
      await run(
        `UPDATE ${t('free_note_claims')} SET email_key = 'sha256:' || encode(sha256(convert_to(email_key, 'UTF8')), 'hex')
          WHERE tenant_id = $1 AND email_key NOT LIKE 'sha256:%'`,
      );
      for (const table of PURGED_TENANT_TABLES)
        await run(`DELETE FROM ${t(table)} WHERE tenant_id = $1`);
      await run(`DELETE FROM ${t('tenants')} WHERE id = $1`);
      return true;
    });
    if (erased) {
      this.logger.log({ event: 'workspace_erased', tenantId, files });
      await this.marker.changed(tenantId);
    }
    return erased;
  }

  /** Once every owned workspace is gone: leaves the others and removes the login. */
  async purgeAccount(userId: string, now = new Date()): Promise<boolean> {
    const t = (name: string) => this.store.table(name);
    const person = await this.store.asSystem((manager) =>
      this.store.person(manager, userId),
    );
    if (!person?.scheduledAt || person.scheduledAt > now) return false;
    // An owned workspace still there failed to be erased: the login stays until it is.
    if ((await this.store.ownedWorkspaces(userId)).length > 0) return false;
    const memberOf = await this.store.memberWorkspaceIds(userId);

    const erased = await this.store.asSystem(async (manager) => {
      const rows = await manager.query<{ id: string }[]>(
        `SELECT id FROM ${t('auth_users')} WHERE id = $1 AND deletion_scheduled_at <= $2 FOR UPDATE`,
        [userId, now],
      );
      if (rows.length === 0) return false;
      const run = (sql: string, args: unknown[] = [userId]) =>
        manager.query(sql, args);
      await run(`DELETE FROM ${t('api_keys')} WHERE created_by_user_id = $1`);
      await run(`DELETE FROM ${t('mcp_connections')} WHERE auth_user_id = $1`);
      await run(
        `DELETE FROM ${t('auth_authorization_codes')} WHERE auth_user_id = $1`,
      );
      await run(`DELETE FROM ${t('roadmap_likes')} WHERE auth_user_id = $1`);
      await run(
        `DELETE FROM ${t('auth_audit_events')} WHERE auth_user_id = $1`,
      );
      await run(
        `DELETE FROM ${t('tenant_invitations')} WHERE lower(email) = lower($1)`,
        [person.email],
      );
      // Referrals: what was not asked to be withdrawn is forfeited. Commissions that other people
      // earned from this person's payments are theirs and are not touched.
      const open = `SELECT id FROM ${t('referral_payouts')} WHERE referrer_user_id = $1 AND status = 'requested'`;
      await run(
        `DELETE FROM ${t('referral_commissions')} WHERE referrer_user_id = $1
          AND (payout_id IS NULL OR payout_id NOT IN (${open}))`,
      );
      await run(
        `DELETE FROM ${t('referrals')} r WHERE r.referrer_user_id = $1
          AND NOT EXISTS (SELECT 1 FROM ${t('referral_commissions')} c WHERE c.referral_id = r.id)`,
      );
      await run(
        `DELETE FROM ${t('referral_participants')} WHERE auth_user_id = $1`,
      );
      // A requested payout is still owed and keeps its Pix key until it is decided.
      await run(
        `UPDATE ${t('referral_payouts')} SET pix_key_enc = '', pix_key_mask = '***'
          WHERE referrer_user_id = $1 AND status <> 'requested'`,
      );
      await run(
        `INSERT INTO ${t('free_note_claims')} (email_key, tenant_id)
         SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM ${t('free_note_claims')} WHERE email_key = $3)
         ON CONFLICT DO NOTHING`,
        [
          hashedEmailKey(normalizeEmailKey(person.email)),
          userId,
          normalizeEmailKey(person.email),
        ],
      );
      await run(`DELETE FROM ${t('free_note_claims')} WHERE email_key = $1`, [
        normalizeEmailKey(person.email),
      ]);
      // Identities, sessions and memberships go with it.
      await run(`DELETE FROM ${t('auth_users')} WHERE id = $1`);
      await this.store.addNotice(manager, {
        subjectId: userId,
        kind: 'completed',
        target: 'account',
        email: person.email,
        workspaceName: null,
        scheduledAt: person.scheduledAt!,
      });
      return true;
    });
    if (erased) {
      this.logger.log({ event: 'account_erased', userId });
      for (const tenantId of memberOf) await this.marker.changed(tenantId);
    }
    return erased;
  }

  private async handle(tenantId: string, now: Date): Promise<void> {
    const workspace = await this.store.inTenant(tenantId, (manager) =>
      this.store.workspace(manager, tenantId),
    );
    if (!workspace?.scheduledAt) return;
    if (workspace.scheduledAt <= now) {
      await this.purgeWorkspace(tenantId, now);
      return;
    }
    // A request that could not reach the provider, or a checkout finished after it.
    // Its failure must not hold back the warning below.
    await this.safely('workspace', tenantId, () =>
      this.billing.stopRenewal(tenantId),
    );
    if (
      workspace.scope !== 'workspace' ||
      workspace.scheduledAt.getTime() - now.getTime() > REMINDER_DAYS * DAY_MS
    )
      return;
    await this.store.inTenant(tenantId, async (manager) => {
      // Locked and read again: it may have been undone a moment ago.
      const current = await this.store.workspace(manager, tenantId, true);
      if (!current?.scheduledAt) return;
      const owner = await this.store.person(manager, workspaceOwnerId(current));
      if (owner)
        await this.store.addNotice(manager, {
          subjectId: tenantId,
          kind: 'reminder',
          target: 'workspace',
          email: owner.email,
          workspaceName: current.name,
          scheduledAt: current.scheduledAt,
        });
    });
  }

  private async remindAccount(userId: string): Promise<void> {
    await this.store.asSystem(async (manager) => {
      const rows = await manager.query<{ email: string; at: Date }[]>(
        `SELECT email, deletion_scheduled_at AS at FROM ${this.store.table('auth_users')}
          WHERE id = $1 AND deletion_scheduled_at IS NOT NULL FOR UPDATE`,
        [userId],
      );
      if (rows.length > 0)
        await this.store.addNotice(manager, {
          subjectId: userId,
          kind: 'reminder',
          target: 'account',
          email: rows[0].email,
          workspaceName: null,
          scheduledAt: rows[0].at,
        });
    });
  }

  /** An account marked while some of its workspaces were not (a failure midway) is finished. */
  private async completeAccountRequests(now: Date): Promise<void> {
    const rows = await this.store.asSystem((manager) =>
      manager.query<
        {
          tenantId: string;
          userId: string;
          requestedAt: Date;
          scheduledAt: Date;
        }[]
      >(
        `SELECT t.id AS "tenantId", u.id AS "userId", u.deletion_requested_at AS "requestedAt",
                u.deletion_scheduled_at AS "scheduledAt"
           FROM ${this.store.table('auth_users')} u
           JOIN ${this.store.table('tenants')} t ON (t.owner_user_id = u.id OR (t.owner_user_id IS NULL AND t.id = u.id))
          WHERE u.deletion_scheduled_at IS NOT NULL AND t.deletion_scheduled_at IS NULL`,
      ),
    );
    for (const row of rows)
      await this.safely('workspace', row.tenantId, async () => {
        await this.marker.mark({
          tenantId: row.tenantId,
          requestedBy: row.userId,
          scope: 'account',
          now: row.requestedAt > now ? now : row.requestedAt,
          scheduledAt: row.scheduledAt,
        });
      });
  }

  private async accountIds(
    now: Date,
    which: 'due' | 'reminder',
  ): Promise<string[]> {
    const rows = await this.store.asSystem((manager) =>
      manager.query<{ id: string }[]>(
        `SELECT id FROM ${this.store.table('auth_users')}
          WHERE deletion_scheduled_at <= $1 AND deletion_scheduled_at > $2`,
        which === 'due'
          ? [now, new Date(0)]
          : [new Date(now.getTime() + REMINDER_DAYS * DAY_MS), now],
      ),
    );
    return rows.map((row) => row.id);
  }

  /** One failure never stops the others. */
  private async safely(
    target: string,
    id: string,
    work: () => Promise<void | boolean>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error({
        event: 'deletion_job_failed',
        target,
        id,
        error: String(error),
      });
    }
  }
}
