import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { workspaceOwnerId } from '@/modules/auth/domain/workspace-owner';
import { DEFAULT_WORKSPACE_NAME } from '@/modules/auth/domain/workspace-name';
import { OtpChallengeService } from '@/modules/security/otp/application/otp-challenge.service';
import { OtpFlowService } from '@/modules/security/otp/application/otp-flow.service';
import {
  OtpDeliveryUnavailableError,
  OtpIssueCooldownError,
  OtpIssueRateLimitError,
} from '@/modules/security/otp/domain/otp-errors';
import type { OtpScopeInput } from '@/modules/security/otp/domain/otp.types';
import {
  DeletionStore,
  returned,
  type DeletionScope,
  type WorkspaceDeletionState,
} from '../infra/deletion.store';
import { matchesWorkspaceName } from '../domain/workspace-name-match';
import { DeletionNotifier } from './deletion-notifier';
import { paysForOthers, WorkspaceMarker } from './workspace-marker';

export type Confirmation = {
  /** The name of the workspace in scope, typed by the person. */
  name: string;
  challengeId: string;
  code: string;
};

const DAY_MS = 86_400_000;

const conflict = (code: string, message: string) =>
  new ConflictException({ code, message });

const accountPending = () =>
  conflict(
    'ACCOUNT_DELETION_PENDING',
    'The account is waiting to be deleted; undo that first',
  );

/** What a signed-in person asks: delete, or undo, a workspace or their whole account. */
@Injectable()
export class AccountDeletionService {
  constructor(
    private readonly store: DeletionStore,
    private readonly marker: WorkspaceMarker,
    private readonly notifier: DeletionNotifier,
    private readonly otp: OtpFlowService,
    private readonly challenges: OtpChallengeService,
    private readonly config: ConfigService,
  ) {}

  private get days(): number {
    return this.config.get<number>('accountDeletion.days') ?? 30;
  }

  async status(userId: string, tenantId: string) {
    const workspace = await this.workspace(tenantId);
    const person = await this.store.asSystem((manager) =>
      this.store.person(manager, userId),
    );
    const owned = await this.store.ownedWorkspaces(userId);
    return {
      days: this.days,
      workspace: {
        id: tenantId,
        confirmName: workspace.name ?? DEFAULT_WORKSPACE_NAME,
        isOwner: workspaceOwnerId(workspace) === userId,
        scheduledAt: workspace.scheduledAt?.toISOString() ?? null,
        scope: workspace.scope,
      },
      account: {
        scheduledAt: person?.scheduledAt?.toISOString() ?? null,
        ownedWorkspaces: owned.map((w) => w.name ?? DEFAULT_WORKSPACE_NAME),
      },
    };
  }

  /** E-mails the code that confirms one deletion. It does not work for any other. */
  async sendCode(
    userId: string,
    tenantId: string,
    target: DeletionScope,
    requestIp?: string,
  ) {
    const person = await this.requirePerson(userId);
    if (target === 'workspace') await this.requireOwner(userId, tenantId);
    try {
      const issued = await this.otp.request({
        ...this.otpScope(person, target, tenantId),
        requestIp,
      });
      return {
        challengeId: issued.challengeId,
        expiresAt: new Date(issued.expiresAt).toISOString(),
        resendAvailableAt: new Date(issued.resendAvailableAt).toISOString(),
      };
    } catch (error) {
      if (
        error instanceof OtpIssueCooldownError ||
        error instanceof OtpIssueRateLimitError ||
        error instanceof OtpDeliveryUnavailableError
      )
        throw new HttpException(
          { code: error.code, message: 'Try requesting a code again later' },
          error.statusCode,
        );
      throw error;
    }
  }

  async deleteWorkspace(
    userId: string,
    tenantId: string,
    input: Confirmation,
    now = new Date(),
  ) {
    const person = await this.requirePerson(userId);
    const workspace = await this.requireOwner(userId, tenantId);
    if (person.scheduledAt) throw accountPending();
    if (workspace.scheduledAt)
      throw conflict(
        'DELETION_ALREADY_REQUESTED',
        'This workspace is already waiting to be deleted',
      );
    // Before the code is spent; the marker checks again under the row lock.
    if ((await this.store.sharedWorkspaceIds(tenantId)).length > 0)
      throw paysForOthers();
    await this.confirm(person, 'workspace', tenantId, workspace, input);
    const scheduledAt = new Date(now.getTime() + this.days * DAY_MS);
    await this.marker.mark({
      tenantId,
      requestedBy: userId,
      scope: 'workspace',
      now,
      scheduledAt,
      ownerEmail: person.email,
    });
    await this.flushNotices();
    return this.status(userId, tenantId);
  }

  async cancelWorkspace(userId: string, tenantId: string, now = new Date()) {
    const person = await this.requirePerson(userId);
    await this.requireOwner(userId, tenantId);
    if (person.scheduledAt) throw accountPending();
    const undone = await this.store.inTenant(tenantId, async (manager) => {
      const rows = returned(
        await manager.query(
          `UPDATE ${this.store.table('tenants')} SET deletion_requested_at = NULL, deletion_scheduled_at = NULL,
              deletion_requested_by = NULL, deletion_scope = NULL, updated_at = now()
            WHERE id = $1 AND deletion_scheduled_at > $2 AND deletion_started_at IS NULL RETURNING id`,
          [tenantId, now],
        ),
      );
      if (rows.length > 0)
        await this.store.dropUnsentNotices(manager, tenantId);
      return rows.length > 0;
    });
    if (!undone) await this.refuseUndo(tenantId);
    await this.marker.record(tenantId, 'workspace.deletion_cancelled');
    await this.marker.changed(tenantId);
    return this.status(userId, tenantId);
  }

  async deleteAccount(
    userId: string,
    tenantId: string,
    input: Confirmation,
    now = new Date(),
  ) {
    const person = await this.requirePerson(userId);
    if (person.scheduledAt)
      throw conflict(
        'DELETION_ALREADY_REQUESTED',
        'This account is already waiting to be deleted',
      );
    await this.confirm(
      person,
      'account',
      tenantId,
      await this.workspace(tenantId),
      input,
    );
    const scheduledAt = new Date(now.getTime() + this.days * DAY_MS);
    await this.store.asSystem(async (manager) => {
      const rows = returned(
        await manager.query(
          `UPDATE ${this.store.table('auth_users')} SET deletion_requested_at = $2, deletion_scheduled_at = $3
            WHERE id = $1 AND deletion_scheduled_at IS NULL RETURNING id`,
          [userId, now, scheduledAt],
        ),
      );
      if (rows.length > 0)
        await this.store.addNotice(manager, {
          subjectId: userId,
          kind: 'requested',
          target: 'account',
          email: person.email,
          workspaceName: null,
          scheduledAt,
        });
    });
    // A failure from here on is completed by the daily job: the account is already marked.
    for (const owned of await this.store.ownedWorkspaces(userId))
      await this.marker.mark({
        tenantId: owned.id,
        requestedBy: userId,
        scope: 'account',
        now,
        scheduledAt,
      });
    await this.marker.record(tenantId, 'account.deletion_requested', {
      scheduled_at: scheduledAt.toISOString(),
    });
    await this.flushNotices();
    return this.status(userId, tenantId);
  }

  async cancelAccount(userId: string, tenantId: string, now = new Date()) {
    const undone = await this.store.asSystem(async (manager) => {
      const rows = returned(
        await manager.query(
          `UPDATE ${this.store.table('auth_users')} SET deletion_requested_at = NULL, deletion_scheduled_at = NULL
            WHERE id = $1 AND deletion_scheduled_at > $2 RETURNING id`,
          [userId, now],
        ),
      );
      if (rows.length === 0) return false;
      // Workspaces already being deleted on their own keep their deadline.
      await manager.query(
        `UPDATE ${this.store.table('tenants')} SET deletion_requested_at = NULL, deletion_scheduled_at = NULL,
            deletion_requested_by = NULL, deletion_scope = NULL, updated_at = now()
          WHERE deletion_requested_by = $1 AND deletion_scope = 'account' AND deletion_started_at IS NULL`,
        [userId],
      );
      await this.store.dropUnsentNotices(manager, userId);
      return true;
    });
    if (!undone)
      throw conflict(
        'DELETION_NOT_REVERSIBLE',
        'There is no account deletion that can still be undone',
      );
    for (const owned of await this.store.ownedWorkspaces(userId))
      await this.marker.changed(owned.id);
    await this.marker.record(tenantId, 'account.deletion_cancelled');
    return this.status(userId, tenantId);
  }

  private async refuseUndo(tenantId: string): Promise<never> {
    const workspace = await this.workspace(tenantId);
    if (workspace.scope === 'account') throw accountPending();
    throw conflict(
      'DELETION_NOT_REVERSIBLE',
      'There is no deletion that can still be undone',
    );
  }

  /** The request is recorded either way; the daily job sends what could not go now. */
  private async flushNotices(): Promise<void> {
    await this.notifier.flush().catch(() => undefined);
  }

  private async workspace(tenantId: string): Promise<WorkspaceDeletionState> {
    const workspace = await this.store.inTenant(tenantId, (manager) =>
      this.store.workspace(manager, tenantId),
    );
    if (!workspace)
      throw new ForbiddenException({
        code: 'TENANT_ACCESS_DENIED',
        message: 'Tenant access denied',
      });
    return workspace;
  }

  private async requireOwner(userId: string, tenantId: string) {
    const workspace = await this.workspace(tenantId);
    if (workspaceOwnerId(workspace) !== userId)
      throw new ForbiddenException({
        code: 'WORKSPACE_OWNER_REQUIRED',
        message: 'Only the owner of the workspace can do this',
      });
    return workspace;
  }

  private async requirePerson(userId: string) {
    const person = await this.store.asSystem((manager) =>
      this.store.person(manager, userId),
    );
    if (!person)
      throw new ForbiddenException({
        code: 'SESSION_REQUIRED',
        message: 'Sign in again',
      });
    return person;
  }

  private async confirm(
    person: { id: string; email: string },
    target: DeletionScope,
    tenantId: string,
    workspace: WorkspaceDeletionState,
    input: Confirmation,
  ): Promise<void> {
    // The name first: a typo must not spend the code.
    if (
      !matchesWorkspaceName(
        input.name,
        workspace.name ?? DEFAULT_WORKSPACE_NAME,
      )
    )
      throw new BadRequestException({
        code: 'DELETION_NAME_MISMATCH',
        message: 'The workspace name does not match',
      });
    const verification = await this.challenges.verify({
      ...this.otpScope(person, target, tenantId),
      challengeId: input.challengeId,
      code: input.code,
    });
    if (!verification.valid)
      // Not 401: the session is fine, only the code is wrong.
      throw new BadRequestException({
        code: 'DELETION_CODE_INVALID',
        message: 'Invalid or expired verification code',
      });
  }

  private otpScope(
    person: { id: string; email: string },
    target: DeletionScope,
    tenantId: string,
  ): OtpScopeInput {
    return {
      audience: 'authenticated',
      productKey: 'corvo',
      channel: 'email',
      purpose: 'account_deletion',
      subjectId: `deletion:${person.id}`,
      target: person.email,
      contextId: createHash('sha256')
        .update(target === 'workspace' ? `workspace:${tenantId}` : 'account')
        .digest('hex'),
    };
  }
}
