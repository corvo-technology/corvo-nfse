import {
  ConflictException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { authorizationTenantMetadataChanged } from '@/modules/auth/application/authorization.events';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import {
  runWithTenant,
  runWithoutDatabaseScope,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  DeletionStore,
  returned,
  type DeletionScope,
} from '../infra/deletion.store';
import { DeletionBilling } from './deletion-billing';

export const paysForOthers = () =>
  new ConflictException({
    code: 'WORKSPACE_PAYS_FOR_OTHERS',
    message:
      'Other workspaces use the plan of this one; delete them before deleting it',
  });

/** What happens to a workspace the moment its deletion is asked. */
@Injectable()
export class WorkspaceMarker {
  private readonly logger = new Logger(WorkspaceMarker.name);

  constructor(
    private readonly store: DeletionStore,
    private readonly billing: DeletionBilling,
    private readonly audit: AccountAuditRecorder,
    @Optional() private readonly events?: ApplicationEventBus,
  ) {}

  /**
   * Makes the workspace read-only and turns off everything that acts on its own. False when it was
   * already waiting to be erased. `ownerEmail` gets the e-mail of a workspace deletion; an account
   * deletion sends a single one of its own.
   */
  async mark(input: {
    tenantId: string;
    requestedBy: string;
    scope: DeletionScope;
    now: Date;
    scheduledAt: Date;
    ownerEmail?: string;
  }): Promise<boolean> {
    const { tenantId, requestedBy, scope, now, scheduledAt } = input;
    const t = (name: string) => this.store.table(name);
    const marked = await this.store.inTenant(tenantId, async (manager) => {
      if (scope === 'account') {
        // Held until commit, so an undo of the account waits and then sees this mark too.
        const pending = await manager.query<unknown[]>(
          `SELECT 1 FROM ${t('auth_users')} WHERE id = $1 AND deletion_scheduled_at IS NOT NULL FOR SHARE`,
          [requestedBy],
        );
        if (pending.length === 0) return false;
      }
      const rows = returned<{ name: string | null }>(
        await manager.query(
          `UPDATE ${t('tenants')} SET deletion_requested_at = $2, deletion_scheduled_at = $3,
              deletion_requested_by = $4, deletion_scope = $5, updated_at = now()
            WHERE id = $1 AND deletion_scheduled_at IS NULL RETURNING name`,
          [tenantId, now, scheduledAt, requestedBy, scope],
        ),
      );
      if (rows.length === 0) return false;
      // Alone, a payer cannot go; with its owner's account, everything goes.
      if (
        scope === 'workspace' &&
        (await this.store.paysForOthers(manager, tenantId))
      )
        throw paysForOthers();
      const off = (sql: string) => manager.query(sql, [tenantId]);
      await off(
        `UPDATE ${t('invoice_schedules')} SET status = 'paused', pause_reason = 'customer', updated_at = now()
          WHERE tenant_id = $1 AND status = 'active'`,
      );
      await off(
        `UPDATE ${t('integration_connections')} SET state = 'paused', updated_at = now()
          WHERE tenant_id = $1 AND state = 'active'`,
      );
      await off(`DELETE FROM ${t('api_keys')} WHERE tenant_id = $1`);
      await off(
        `UPDATE ${t('mcp_connections')} SET revoked_at = now() WHERE tenant_id = $1 AND revoked_at IS NULL`,
      );
      await off(
        `UPDATE ${t('auth_sessions')} SET revoked_at = now(), updated_at = now()
          WHERE active_tenant_id = $1 AND kind = 'oauth_refresh' AND client_id <> 'corvo-web' AND revoked_at IS NULL`,
      );
      await off(
        `DELETE FROM ${t('auth_authorization_codes')} WHERE tenant_id = $1`,
      );
      await off(
        `UPDATE ${t('tenant_invitations')} SET status = 'revoked', updated_at = now()
          WHERE tenant_id = $1 AND status = 'pending'`,
      );
      if (input.ownerEmail)
        await this.store.addNotice(manager, {
          subjectId: tenantId,
          kind: 'requested',
          target: 'workspace',
          email: input.ownerEmail,
          workspaceName: rows[0].name,
          scheduledAt,
        });
      return true;
    });
    if (!marked) return false;

    await this.record(tenantId, 'workspace.deletion_requested', {
      scope,
      scheduled_at: scheduledAt.toISOString(),
    });
    await this.changed(tenantId);
    try {
      await this.billing.stopRenewal(tenantId);
    } catch (error) {
      // The daily job repeats it until the provider accepts.
      this.logger.error({
        event: 'deletion_stop_renewal_failed',
        tenantId,
        error: String(error),
      });
    }
    return true;
  }

  async record(
    tenantId: string,
    action:
      | 'workspace.deletion_requested'
      | 'workspace.deletion_cancelled'
      | 'account.deletion_requested'
      | 'account.deletion_cancelled',
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    await runWithoutDatabaseScope(() =>
      runWithTenant(tenantId, () =>
        this.audit.record({
          tenantId,
          action,
          target: { type: 'workspace', id: tenantId },
          metadata,
        }),
      ),
    );
  }

  async changed(tenantId: string): Promise<void> {
    await this.events?.publishAndWait(
      authorizationTenantMetadataChanged(tenantId),
    );
  }
}
