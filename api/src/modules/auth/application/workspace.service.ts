import { randomUUID } from 'node:crypto';
import {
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

export type Workspace = { id: string; name: string };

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
  ) {}

  /**
   * A new workspace starts with no paid plan and no welcome notes. In the cloud only someone who
   * owns a workspace with a live paid plan may create one. The same key returns the same
   * workspace, so a double click creates one.
   */
  async create(
    user: AuthUser,
    input: { name: string; creationKey: string },
  ): Promise<Workspace> {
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
        if (!selfHosted) await this.assertMayCreate(user.id);
        const id = randomUUID();
        const period = calendarPeriod();
        await this.workspaces.create({
          tenantId: id,
          authUserId: user.id,
          ownerUserId: user.id,
          name: input.name,
          creationKey: input.creationKey,
          planId: selfHosted
            ? await this.workspaces.selfHostedPlanId()
            : await this.workspaces.freePlanId(),
          billingEmail: user.email,
          currentPeriodStart: period.start,
          currentPeriodEnd: period.end,
          role: 'admin',
          permissions: permissionsForTenantRole('admin'),
          grantWelcomeNotes: false,
        });
        return { workspace: { id, name: input.name }, created: true };
      }),
    );

    if (result.created) {
      await this.events.publishAndWait(authorizationContextChanged(user.id));
      await this.record('workspace.created', result.workspace);
    }
    return result.workspace;
  }

  /**
   * Adds to each workspace of the selector whether the person owns it and, for an owner in the
   * cloud, whether its plan is active. One query for all of them.
   */
  async describeForSelector<T extends { tenantId: string }>(
    userId: string,
    tenants: T[],
  ): Promise<Array<T & { isOwner: boolean; planActive: boolean | null }>> {
    const plans = await runAsSystem('billing-eligibility', () =>
      this.workspaces.ownedPlans(userId),
    );
    const owned = new Map(plans.map((plan) => [plan.tenantId, plan]));
    return tenants.map((tenant) => {
      const plan = owned.get(tenant.tenantId);
      return {
        ...tenant,
        isOwner: plan !== undefined,
        planActive:
          plan && this.mode !== 'self_hosted'
            ? hasLivePaidPlan(plan.planSlug, plan.status, plan.paidUntil)
            : null,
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
    // Every member sees the name in their selector.
    await this.events.publishAndWait(
      authorizationTenantMetadataChanged(tenantId),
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
      throw new ForbiddenException({
        code: 'WORKSPACE_PLAN_REQUIRED',
        message: 'An active paid plan is required to create a workspace',
      });
  }

  /** On the trail of the workspace it is about, whichever one the request came from. */
  private record(
    action: 'workspace.created' | 'workspace.renamed',
    workspace: Workspace,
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
        }),
      ),
    );
  }
}
