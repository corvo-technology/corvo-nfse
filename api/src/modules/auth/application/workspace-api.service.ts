import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  runWithoutDatabaseScope,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { isUniqueViolation } from '@/infra/persistence/typeorm/unique-violation';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import {
  BillingUsageService,
  type NoteQuota,
} from '@/modules/billing/application/billing-usage.service';
import { DEPLOYMENT_MODE, type DeploymentMode } from '@/shared/deployment-mode';
import { CursorPage, type CursorQuery } from '@/shared/http/pagination';
import { DEFAULT_WORKSPACE_NAME } from '../domain/workspace-name';
import {
  SharedPlanDirectory,
  type SharedWorkspace,
  type SharedWorkspaceChange,
} from '../infra/shared-plan.directory';
import { WorkspaceService } from './workspace.service';

/** A workspace that uses the plan of the API key's workspace. */
export type ApiWorkspace = {
  id: string;
  name: string;
  externalId: string | null;
  monthlyLimit: number | null;
  used: number;
  remaining: number | null;
  createdAt: Date;
};

export type ApiWorkspaceUsageRow = Omit<ApiWorkspace, 'createdAt'> & {
  isPrincipal: boolean;
};

export type ApiWorkspaceUsage = {
  periodStart: Date;
  periodEnd: Date;
  /** Notes of the plan; null for a key of a workspace that uses another one's plan. */
  included: number | null;
  used: number;
  remaining: number | null;
  /** The plan has no limit of notes. The fields above are about service notes. */
  unlimited: boolean;
  services: NoteQuota;
  products: NoteQuota;
  /** NF-e/NFC-e left in packs paid with avulsos; 0 for a key of a shared workspace. */
  packRemaining: number;
  workspaces: ApiWorkspaceUsageRow[];
};

const notFound = () =>
  new NotFoundException({
    code: 'WORKSPACE_NOT_FOUND',
    message: 'Workspace not found',
  });

const planShared = () =>
  new ForbiddenException({
    code: 'WORKSPACE_PLAN_SHARED',
    message:
      "This workspace uses another workspace's plan; use the key of the workspace that pays",
  });

const externalIdTaken = () =>
  new ConflictException({
    code: 'WORKSPACE_EXTERNAL_ID_TAKEN',
    message: 'Another workspace already has this externalId',
  });

const left = (limit: number | null, used: number) =>
  limit === null ? null : Math.max(limit - used, 0);

/**
 * The workspace routes of the public API. `keyTenantId` is always the workspace of the API key, and
 * the request runs in its database scope.
 */
@Injectable()
export class WorkspaceApiService {
  constructor(
    private readonly workspaces: WorkspaceService,
    private readonly directory: SharedPlanDirectory,
    private readonly usageService: BillingUsageService,
    private readonly audit: AccountAuditRecorder,
    @Optional()
    @Inject(DEPLOYMENT_MODE)
    private readonly mode: DeploymentMode = 'cloud',
  ) {}

  async create(
    keyTenantId: string,
    input: {
      name: string;
      externalId?: string;
      monthlyLimit?: number | null;
      idempotencyKey?: string;
    },
  ): Promise<{ workspace: ApiWorkspace; created: boolean }> {
    await this.requirePayer(keyTenantId);
    const create = () =>
      this.workspaces.createForPayer(keyTenantId, {
        ...input,
        monthlyLimit: input.monthlyLimit ?? null,
      });
    // A concurrent PATCH can take the externalId between the lookup and the insert: looking it up
    // again then finds that workspace.
    const result = await create().catch((error: unknown) => {
      if (isUniqueViolation(error)) return create();
      throw error;
    });
    return {
      workspace: await this.get(keyTenantId, result.id),
      created: result.created,
    };
  }

  async list(
    keyTenantId: string,
    options: CursorQuery & { externalId?: string },
  ): Promise<CursorPage<ApiWorkspace>> {
    await this.requirePayer(keyTenantId);
    const page = await this.directory.listPage(
      keyTenantId,
      options,
      options.externalId,
    );
    const used = await this.used(
      keyTenantId,
      page.data.map((row) => row.id),
    );
    return page.map((row) => this.present(row, used.get(row.id) ?? 0));
  }

  /** A key of a workspace that uses another one's plan finds only its own. */
  async get(keyTenantId: string, id: string): Promise<ApiWorkspace> {
    const self = await this.directory.workspace(keyTenantId);
    const payerId = self?.billingTenantId;
    if (payerId && id !== keyTenantId) throw notFound();
    const row = await this.directory.shared(payerId ?? keyTenantId, { id });
    if (!row) throw notFound();
    const used = await this.used(payerId ?? keyTenantId, [id], keyTenantId);
    return this.present(row, used.get(id) ?? 0);
  }

  async update(
    keyTenantId: string,
    id: string,
    change: SharedWorkspaceChange,
  ): Promise<ApiWorkspace> {
    await this.requirePayer(keyTenantId);
    const before = await this.directory.shared(keyTenantId, { id });
    if (!before) throw notFound();
    if (before.deletionScheduledAt)
      throw new ConflictException({
        code: 'WORKSPACE_PENDING_DELETION',
        message:
          'This workspace is waiting to be deleted and is read-only until then',
      });
    const changed = await this.directory
      .change(keyTenantId, id, change)
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw externalIdTaken();
        throw error;
      });
    if (!changed) throw notFound();
    if (change.name !== undefined && change.name !== before.name)
      await this.workspaces.renamed(id, change.name);
    if (
      change.monthlyLimit !== undefined &&
      change.monthlyLimit !== before.monthlyLimit
    ) {
      const label = change.name ?? before.name ?? DEFAULT_WORKSPACE_NAME;
      await runWithoutDatabaseScope(() =>
        runWithTenant(id, () =>
          this.audit.record({
            tenantId: id,
            action: 'workspace.limit_changed',
            target: { type: 'workspace', id, label },
            metadata: { from: before.monthlyLimit, to: change.monthlyLimit },
          }),
        ),
      );
    }
    return this.get(keyTenantId, id);
  }

  async usage(keyTenantId: string): Promise<ApiWorkspaceUsage> {
    const self = await this.directory.workspace(keyTenantId);
    const status = await this.usageService.status(keyTenantId);
    const used = status.period.authorized + status.period.reserved;
    const period = {
      periodStart: status.period.periodStart,
      periodEnd: status.period.periodEnd,
    };
    const types = {
      unlimited: status.unlimited,
      services: status.services,
      products: status.products,
      packRemaining: status.packRemaining,
    };
    if (self?.billingTenantId) {
      const own = await this.get(keyTenantId, keyTenantId);
      const { createdAt: _createdAt, ...row } = own;
      return {
        ...period,
        ...types,
        included: null,
        used: own.used,
        remaining: own.remaining,
        workspaces: [{ ...row, isPrincipal: false }],
      };
    }
    // Self-hosted has no plan to share, and its usage period is not a database row.
    const shared =
      this.mode === 'self_hosted'
        ? []
        : await this.directory.consumption(keyTenantId, status.period);
    const externalIds = await this.directory.externalIds(keyTenantId);
    const principal: ApiWorkspaceUsageRow = {
      id: keyTenantId,
      name: self?.name ?? DEFAULT_WORKSPACE_NAME,
      externalId: null,
      monthlyLimit: null,
      used: Math.max(
        used - shared.reduce((sum, row) => sum + row.planPaid, 0),
        0,
      ),
      remaining: null,
      isPrincipal: true,
    };
    return {
      ...period,
      ...types,
      included: status.period.included,
      used,
      remaining: status.blocked ? 0 : status.included_remaining,
      workspaces: [
        principal,
        ...shared.map((row) => ({
          id: row.id,
          name: row.name ?? DEFAULT_WORKSPACE_NAME,
          externalId: externalIds.get(row.id) ?? null,
          monthlyLimit: row.monthlyLimit,
          used: row.used,
          remaining: left(row.monthlyLimit, row.used),
          isPrincipal: false,
        })),
      ],
    };
  }

  /**
   * Notes each workspace used in the payer's period. `scopeTenantId` is the workspace whose own
   * billing status gives that period: the key's.
   */
  private async used(
    payerId: string,
    ids: string[],
    scopeTenantId: string = payerId,
  ): Promise<Map<string, number>> {
    // Nothing shares a plan on a self-hosted instance.
    if (ids.length === 0 || this.mode === 'self_hosted') return new Map();
    const { period } = await this.usageService.status(scopeTenantId);
    const rows = await this.directory.consumption(payerId, period, ids);
    return new Map(rows.map((row) => [row.id, row.used]));
  }

  private present(row: SharedWorkspace, used: number): ApiWorkspace {
    return {
      id: row.id,
      name: row.name ?? DEFAULT_WORKSPACE_NAME,
      externalId: row.externalId,
      monthlyLimit: row.monthlyLimit,
      used,
      remaining: left(row.monthlyLimit, used),
      createdAt: row.createdAt,
    };
  }

  /** A workspace that uses another one's plan cannot manage workspaces. */
  private async requirePayer(tenantId: string): Promise<void> {
    const self = await this.directory.workspace(tenantId);
    if (self?.billingTenantId) throw planShared();
  }
}
