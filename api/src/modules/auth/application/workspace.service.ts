import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import {
  runAsSystem,
  runWithoutDatabaseScope,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { hasLivePaidPlan } from '@/modules/billing/application/live-paid-plan';
import { DEPLOYMENT_MODE, type DeploymentMode } from '@/shared/deployment-mode';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { calendarPeriod } from '@/modules/billing/domain/billing-policy';
import type { AuthUser } from '../domain/auth-user';
import { permissionsForTenantRole } from '../domain/permission';
import { IWorkspaceRepository } from '../domain/workspace.repository';
import {
  authorizationContextChanged,
  authorizationTenantMetadataChanged,
} from './authorization.events';
import { AuthUserService } from './auth-user.service';

export type Workspace = { id: string; name: string };

export type WorkspaceBilling = 'own' | 'shared';

const planRequired = () =>
  new ForbiddenException({
    code: 'WORKSPACE_PLAN_REQUIRED',
    message: 'An active paid plan is required to create a workspace',
  });

/** Creating and renaming the workspaces of an account. Each one is a tenant of its own. */
@Injectable()
export class WorkspaceService {
  constructor(
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly workspaces: IWorkspaceRepository,
    private readonly events: ApplicationEventBus,
    private readonly audit: AccountAuditRecorder,
    @Optional()
    @Inject(DEPLOYMENT_MODE)
    private readonly mode: DeploymentMode = 'cloud',
    /** Only to create with an API key, where no signed-in person is at hand. */
    @Optional() private readonly users?: AuthUserService,
  ) {}

  /**
   * A new workspace starts with no paid plan and no welcome notes. In the cloud only someone who
   * owns a workspace with a live paid plan may create one. The same key returns the same
   * workspace, so a double click creates one.
   *
   * A `shared` workspace spends the notes of the workspace the request came from (or of that one's
   * payer): the person must own the payer and its plan must be live.
   */
  async create(
    user: AuthUser,
    input: {
      name: string;
      creationKey: string;
      billing?: WorkspaceBilling;
      monthlyLimit?: number | null;
      /** The workspace of the session; needed for `shared`. */
      currentTenantId?: string;
    },
  ): Promise<Workspace> {
    const billing = input.billing ?? 'own';
    const monthlyLimit = input.monthlyLimit ?? null;
    if (billing === 'own' && monthlyLimit !== null)
      throw new BadRequestException({
        code: 'WORKSPACE_LIMIT_NOT_ALLOWED',
        message: 'Only a workspace that shares a plan has a monthly limit',
      });
    if (billing === 'shared' && this.mode === 'self_hosted')
      throw new BadRequestException({
        code: 'WORKSPACE_SHARING_UNAVAILABLE',
        message: 'A self-hosted instance has no plan to share',
      });
    // The request runs inside the current workspace: creating another one needs its own scope.
    const result = await runAsSystem('workspace-bootstrap', () =>
      this.unitOfWork.execute(async () => {
        await this.workspaces.lockUser(user.id);
        const existing = await this.workspaces.findByCreationKey(
          user.id,
          input.creationKey,
        );
        if (existing)
          return {
            workspace: { id: existing.id, name: existing.name ?? '' },
            created: false,
          };

        // A new workspace would outlive the account that is about to be deleted.
        if (user.deletionScheduledAt)
          throw new ConflictException({
            code: 'ACCOUNT_DELETION_PENDING',
            message: 'The account is waiting to be deleted; undo that first',
          });
        const selfHosted = this.mode === 'self_hosted';
        let payerId: string | undefined;
        if (billing === 'shared')
          payerId = await this.assertMayShare(user.id, input.currentTenantId);
        else if (!selfHosted) await this.assertMayCreate(user.id);
        const id = await this.insert(user, {
          name: input.name,
          creationKey: input.creationKey,
          ...(payerId ? { payerId, monthlyLimit } : {}),
        });
        return { workspace: { id, name: input.name }, created: true };
      }),
    );

    if (result.created) {
      await this.events.publishAndWait(authorizationContextChanged(user.id));
      await this.record('workspace.created', result.workspace, {
        billing,
        ...(billing === 'shared' ? { monthlyLimit } : {}),
      });
    }
    return result.workspace;
  }

  /**
   * A workspace created with the payer's API key. It always shares that plan and belongs to the
   * payer's owner. The same `externalId` or idempotency key answers with the workspace already
   * created, unchanged.
   */
  async createForPayer(
    payerId: string,
    input: {
      name: string;
      externalId?: string;
      monthlyLimit: number | null;
      idempotencyKey?: string;
    },
  ): Promise<{ id: string; created: boolean }> {
    if (this.mode === 'self_hosted')
      throw new BadRequestException({
        code: 'WORKSPACE_SHARING_UNAVAILABLE',
        message: 'A self-hosted instance has no plan to share',
      });
    // Hashed with the payer: the same value sent with another payer's key is another request.
    const creationKey = input.idempotencyKey
      ? `api:${createHash('sha256').update(`${payerId}:${input.idempotencyKey}`).digest('hex').slice(0, 60)}`
      : undefined;
    const result = await runAsSystem('workspace-bootstrap', () =>
      this.unitOfWork.execute(async () => {
        const ownerId = await this.workspaces.ownerOf(payerId);
        // Serializes the creations of this owner, so one externalId makes one workspace.
        await this.workspaces.lockUser(ownerId);
        const existing =
          (creationKey
            ? await this.workspaces.findByCreationKey(ownerId, creationKey)
            : null) ??
          (input.externalId !== undefined
            ? await this.workspaces.findShared(payerId, input.externalId)
            : null);
        if (existing) return { id: existing.id, ownerId, created: false };

        const user = await this.users?.findById(ownerId);
        if (!user) throw planRequired();
        if (user.deletionScheduledAt)
          throw new ConflictException({
            code: 'ACCOUNT_DELETION_PENDING',
            message: 'The account is waiting to be deleted; undo that first',
          });
        await this.assertMayShare(ownerId, payerId);
        const id = await this.insert(user, {
          name: input.name,
          creationKey,
          externalId: input.externalId,
          payerId,
          monthlyLimit: input.monthlyLimit,
        });
        return { id, ownerId, created: true };
      }),
    );
    if (result.created) {
      await runWithoutDatabaseScope(() =>
        this.events.publishAndWait(
          authorizationContextChanged(result.ownerId),
        ),
      );
      await this.record(
        'workspace.created',
        { id: result.id, name: input.name },
        { billing: 'shared', monthlyLimit: input.monthlyLimit },
      );
    }
    return { id: result.id, created: result.created };
  }

  private async insert(
    user: AuthUser,
    input: {
      name: string;
      creationKey?: string;
      externalId?: string;
      payerId?: string;
      monthlyLimit?: number | null;
    },
  ): Promise<string> {
    const selfHosted = this.mode === 'self_hosted';
    const id = randomUUID();
    const period = calendarPeriod();
    await this.workspaces.create({
      tenantId: id,
      authUserId: user.id,
      ownerUserId: user.id,
      name: input.name,
      creationKey: input.creationKey,
      externalId: input.externalId,
      planId: selfHosted
        ? await this.workspaces.selfHostedPlanId()
        : await this.workspaces.freePlanId(),
      billingEmail: user.email,
      currentPeriodStart: period.start,
      currentPeriodEnd: period.end,
      role: 'admin',
      permissions: permissionsForTenantRole('admin'),
      grantWelcomeNotes: false,
      ...(input.payerId
        ? {
            billingTenantId: input.payerId,
            monthlyNoteLimit: input.monthlyLimit ?? null,
          }
        : {}),
    });
    return id;
  }

  /**
   * Adds to each workspace of the selector whether the person owns it, whether it shares another
   * one's plan and, for an owner, the payer, the plan's name and, in the cloud, whether that plan
   * is active.
   */
  async describeForSelector<T extends { tenantId: string }>(
    userId: string,
    tenants: T[],
  ): Promise<
    Array<
      T & {
        isOwner: boolean;
        planActive: boolean | null;
        sharesPlan: boolean;
        payerTenantId: string | null;
        planName: string | null;
      }
    >
  > {
    const { plans, payers } = await runAsSystem(
      'billing-eligibility',
      async () => ({
        plans: await this.workspaces.ownedPlans(userId),
        payers: await this.workspaces.payersOf(
          tenants.map((tenant) => tenant.tenantId),
        ),
      }),
    );
    const owned = new Map(plans.map((plan) => [plan.tenantId, plan]));
    return tenants.map((tenant) => {
      const own = owned.get(tenant.tenantId);
      const payerId = payers.get(tenant.tenantId) ?? null;
      const plan = own && payerId ? owned.get(payerId) : own;
      return {
        ...tenant,
        isOwner: own !== undefined,
        planActive:
          plan && this.mode !== 'self_hosted'
            ? hasLivePaidPlan(plan.planSlug, plan.status, plan.paidUntil)
            : null,
        sharesPlan: payerId !== null,
        payerTenantId: own ? payerId : null,
        planName: plan?.planName ?? null,
      };
    });
  }

  /** What `create` would refuse, without creating: for a preview. */
  async assertCanCreate(userId: string): Promise<void> {
    if (this.mode === 'self_hosted') return;
    await runAsSystem('workspace-bootstrap', () =>
      this.assertMayCreate(userId),
    );
  }

  async rename(tenantId: string, name: string): Promise<Workspace> {
    await this.workspaces.rename(tenantId, name);
    return this.renamed(tenantId, name);
  }

  /** What follows a new name, however it was written. */
  async renamed(tenantId: string, name: string): Promise<Workspace> {
    // Every member sees the name in their selector.
    await runWithoutDatabaseScope(() =>
      this.events.publishAndWait(authorizationTenantMetadataChanged(tenantId)),
    );
    const workspace = { id: tenantId, name };
    await this.record('workspace.renamed', workspace);
    return workspace;
  }

  private async assertMayCreate(userId: string): Promise<void> {
    const plans = await this.workspaces.ownedPlans(userId);
    if (
      !plans.some((plan) =>
        hasLivePaidPlan(plan.planSlug, plan.status, plan.paidUntil),
      )
    )
      throw planRequired();
  }

  /** The payer a new shared workspace would use, or the refusal. */
  private async assertMayShare(
    userId: string,
    currentTenantId: string | undefined,
  ): Promise<string> {
    if (!currentTenantId) throw planRequired();
    const payer = await this.workspaces.lockPayer(currentTenantId);
    const plan = (await this.workspaces.ownedPlans(userId)).find(
      (owned) => owned.tenantId === payer.tenantId,
    );
    if (!plan || !hasLivePaidPlan(plan.planSlug, plan.status, plan.paidUntil))
      throw planRequired();
    if (payer.deletionScheduledAt)
      throw new ConflictException({
        code: 'WORKSPACE_PENDING_DELETION',
        message: 'The workspace that would pay is waiting to be deleted',
      });
    return payer.tenantId;
  }

  /** On the trail of the workspace it is about, whichever one the request came from. */
  private record(
    action: 'workspace.created' | 'workspace.renamed',
    workspace: Workspace,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    return runWithoutDatabaseScope(() =>
      runWithTenant(workspace.id, () =>
        this.audit.record({
          tenantId: workspace.id,
          action,
          target: {
            type: 'workspace',
            id: workspace.id,
            label: workspace.name,
          },
          ...(metadata ? { metadata } : {}),
        }),
      ),
    );
  }
}
