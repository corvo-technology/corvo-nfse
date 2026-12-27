import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  runWithoutDatabaseScope,
  runWithTenant,
  runAsSystem,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { LOCK_PORT } from '@/infra/redis/redis.constants';
import type { LockPort } from '@/infra/redis/lock.port';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import {
  BillingUsageService,
  type NoteQuota,
} from '@/modules/billing/application/billing-usage.service';
import { DEPLOYMENT_MODE, type DeploymentMode } from '@/shared/deployment-mode';
import { accountNotice } from '@/shared/events/account-notice.events';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { workspaceOwnerId } from '../domain/workspace-owner';
import { DEFAULT_WORKSPACE_NAME } from '../domain/workspace-name';
import { IWorkspaceRepository } from '../domain/workspace.repository';
import {
  SharedPlanDirectory,
  type DirectoryWorkspace,
} from '../infra/shared-plan.directory';
import { AuthUserService } from './auth-user.service';

const DAY_MS = 86_400_000;

export type WorkspaceUsageRow = {
  id: string;
  name: string;
  isPrincipal: boolean;
  used: number;
  monthlyLimit: number | null;
  remaining: number | null;
};

export type WorkspaceUsage =
  | {
      role: 'payer';
      planName: string;
      planSlug: string;
      included: number;
      used: number;
      remaining: number;
      avulsoBalance: number;
      unlimited: boolean;
      services: NoteQuota;
      products: NoteQuota;
      packRemaining: number;
      /** Every note of the period, both types. */
      emitted: number;
      periodStart: Date;
      periodEnd: Date;
      workspaces: WorkspaceUsageRow[];
    }
  | {
      role: 'shared';
      used: number;
      monthlyLimit: number | null;
      remaining: number | null;
      unlimited: boolean;
      services: NoteQuota;
      products: NoteQuota;
      periodEnd: Date;
      payerContactName: string | null;
      workspaces: [];
    };

/** What a payer and the workspaces that use its plan can see and change. */
@Injectable()
export class WorkspacePlanService {
  constructor(
    private readonly usageService: BillingUsageService,
    private readonly directory: SharedPlanDirectory,
    private readonly workspaces: IWorkspaceRepository,
    private readonly users: AuthUserService,
    private readonly events: ApplicationEventBus,
    private readonly audit: AccountAuditRecorder,
    @Inject(LOCK_PORT) private readonly locks: LockPort,
    @Optional()
    @Inject(DEPLOYMENT_MODE)
    private readonly mode: DeploymentMode = 'cloud',
  ) {}

  async usage(tenantId: string, userId: string): Promise<WorkspaceUsage> {
    const status = await this.usageService.status(tenantId);
    const used = status.period.authorized + status.period.reserved;
    if (status.shared) {
      const limit = status.shared.monthlyLimit;
      return {
        role: 'shared',
        used,
        monthlyLimit: limit,
        remaining: limit === null ? null : Math.max(limit - used, 0),
        unlimited: status.unlimited,
        services: status.services,
        products: status.products,
        periodEnd: status.period.periodEnd,
        payerContactName: await this.ownerName(status.shared.payerTenantId),
        workspaces: [],
      };
    }
    // Self-hosted has no plan to share, and its usage period is not a database row.
    const shared =
      this.mode === 'self_hosted'
        ? []
        : await this.directory.consumption(tenantId, status.period);
    const remaining = status.blocked ? 0 : status.included_remaining;
    const principal = await this.directory.workspace(tenantId);
    const own = Math.max(
      used - shared.reduce((sum, row) => sum + row.planPaid, 0),
      0,
    );
    const others: WorkspaceUsageRow[] = (await this.owns(userId, tenantId))
      ? shared.map((row) => ({
          id: row.id,
          name: row.name ?? DEFAULT_WORKSPACE_NAME,
          isPrincipal: false,
          used: row.used,
          monthlyLimit: row.monthlyLimit,
          remaining:
            row.monthlyLimit === null
              ? null
              : Math.max(row.monthlyLimit - row.used, 0),
        }))
      : [];
    return {
      role: 'payer',
      planName: status.plan.name,
      planSlug: status.plan.slug,
      included: status.period.included,
      used,
      remaining,
      avulsoBalance: status.avulsoBalance,
      unlimited: status.unlimited,
      services: status.services,
      products: status.products,
      packRemaining: status.packRemaining,
      emitted: status.emitted,
      periodStart: status.period.periodStart,
      periodEnd: status.period.periodEnd,
      workspaces: [
        {
          id: tenantId,
          name: principal?.name ?? DEFAULT_WORKSPACE_NAME,
          isPrincipal: true,
          used: own,
          monthlyLimit: null,
          remaining,
        },
        ...others,
      ],
    };
  }

  /** Applies at once. A limit below what was already used only blocks further notes. */
  async setLimit(
    userId: string,
    tenantId: string,
    monthlyLimit: number | null,
  ) {
    const target = await this.directory.workspace(tenantId);
    const payerId = target?.billingTenantId;
    // Anything else is "not found": whether a workspace exists is not this caller's business.
    if (
      !target ||
      !payerId ||
      !(await this.owns(userId, payerId)) ||
      !(await this.directory.setLimit(payerId, tenantId, monthlyLimit))
    )
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Resource not found',
      });
    const name = target.name ?? DEFAULT_WORKSPACE_NAME;
    await runWithoutDatabaseScope(() =>
      runWithTenant(tenantId, () =>
        this.audit.record({
          tenantId,
          action: 'workspace.limit_changed',
          target: { type: 'workspace', id: tenantId, label: name },
          metadata: { from: target.monthlyLimit, to: monthlyLimit },
        }),
      ),
    );
    return { id: tenantId, name, monthlyLimit };
  }

  async requestMore(
    tenantId: string,
  ): Promise<{ requested: true; alreadyRequested: boolean }> {
    const workspace: DirectoryWorkspace | null =
      await this.directory.workspace(tenantId);
    if (!workspace?.billingTenantId)
      throw new ConflictException({
        code: 'WORKSPACE_NOT_SHARED',
        message: 'This workspace has its own plan',
      });
    const first = await this.locks.acquire(`limit-request:${tenantId}`, {
      ttlMs: DAY_MS,
    });
    if (first)
      this.events.publishBestEffort(
        accountNotice(workspace.billingTenantId, {
          kind: 'workspace-limit-requested',
          sharedTenantId: tenantId,
          workspaceName: workspace.name,
        }),
      );
    return { requested: true, alreadyRequested: !first };
  }

  /** The person is the owner of the workspace and still belongs to it. */
  private async owns(userId: string, tenantId: string): Promise<boolean> {
    const owned = await runAsSystem('billing-eligibility', () =>
      this.workspaces.ownedPlans(userId),
    );
    return owned.some((plan) => plan.tenantId === tenantId);
  }

  /** The payer owner's display name; never an e-mail address. */
  private async ownerName(payerId: string): Promise<string | null> {
    const payer = await this.directory.workspace(payerId);
    if (!payer) return null;
    const ownerId = workspaceOwnerId(payer);
    const name = ownerId
      ? (await this.users.findById(ownerId))?.name?.trim()
      : undefined;
    return name && !name.includes('@') ? name : null;
  }
}
