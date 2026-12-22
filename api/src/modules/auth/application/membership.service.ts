import { CursorQuery } from '@/shared/http/pagination';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  TenantMembership,
  TenantMembershipRole,
} from '../domain/tenant-membership';
import {
  LastTenantAdminError,
  WorkspaceOwnerProtectedError,
} from '../domain/errors';
import { ITenantMembershipRepository } from '../domain/tenant-membership.repository';
import { permissionsForTenantRole } from '../domain/permission';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { authorizationContextChanged } from './authorization.events';
import { runWithoutDatabaseScope } from '@/infra/persistence/typeorm/tenant-context.storage';

@Injectable()
export class MembershipService {
  listPage(tenantId: string, options: CursorQuery) {
    return this.membershipRepository.listPage(tenantId, options);
  }

  constructor(
    @Inject(ITenantMembershipRepository)
    private readonly membershipRepository: ITenantMembershipRepository,
    private readonly events: ApplicationEventBus,
    private readonly audit: AccountAuditRecorder,
    private readonly unitOfWork: UnitOfWorkPort,
  ) {}

  async create(input: {
    authUserId: string;
    tenantId: string;
    role: TenantMembershipRole;
  }): Promise<TenantMembership> {
    const now = new Date();
    const membership = await this.membershipRepository.save(
      {
        id: crypto.randomUUID(),
        authUserId: input.authUserId,
        tenantId: input.tenantId,
        role: input.role,
        permissions: permissionsForTenantRole(input.role),
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      input.tenantId,
    );
    await this.events.publishAndWait(
      authorizationContextChanged(membership.authUserId),
    );
    return membership;
  }

  workspaceName(tenantId: string): Promise<string | null> {
    return this.membershipRepository.workspaceName(tenantId);
  }

  /** How many workspaces the person belongs to today. */
  async activeWorkspaceCount(authUserId: string): Promise<number> {
    // The account's own list: with a workspace in scope it would show that one alone.
    const memberships = await runWithoutDatabaseScope(() =>
      this.membershipRepository.listActiveByAuthUser(authUserId),
    );
    return memberships.length;
  }

  ownerUserId(tenantId: string): Promise<string | null> {
    return this.membershipRepository.ownerUserId(tenantId);
  }

  async listForTenant(tenantId: string): Promise<TenantMembership[]> {
    return this.membershipRepository.listByTenant(tenantId);
  }

  /**
   * One change at a time per workspace, so simultaneous requests can never leave it without an
   * admin.
   */
  async update(
    membership: TenantMembership,
    tenantId: string,
  ): Promise<TenantMembership> {
    return this.unitOfWork.execute(async () => {
      await this.membershipRepository.lockMembers(tenantId);
      return this.apply(membership, tenantId);
    });
  }

  findByUser(
    authUserId: string,
    tenantId: string,
  ): Promise<TenantMembership | null> {
    return this.membershipRepository.findByAuthUserAndTenant(
      authUserId,
      tenantId,
    );
  }

  /** Requires an active unit of work; see `update`. */
  lock(tenantId: string): Promise<void> {
    return this.membershipRepository.lockMembers(tenantId);
  }

  private async apply(
    membership: TenantMembership,
    tenantId: string,
  ): Promise<TenantMembership> {
    const current = await this.membershipRepository.findByIdAndTenantId(
      membership.id,
      tenantId,
    );
    if (!current)
      throw new NotFoundException({
        code: 'MEMBER_NOT_FOUND',
        message: 'Member not found',
      });
    // The owner is never removed or demoted, whoever asks.
    if (
      current.isActive &&
      current.role === 'admin' &&
      (!membership.isActive || membership.role !== 'admin') &&
      (await this.membershipRepository.ownerUserId(current.tenantId)) ===
        current.authUserId
    )
      throw new WorkspaceOwnerProtectedError();
    if (
      current.isActive &&
      current.role === 'admin' &&
      (!membership.isActive || membership.role !== 'admin')
    ) {
      const activeAdmins = await this.membershipRepository.listActiveByTenant(
        current.tenantId,
      );
      if (activeAdmins.filter((item) => item.role === 'admin').length <= 1) {
        throw new LastTenantAdminError();
      }
    }

    const updated = await this.membershipRepository.update(
      {
        ...membership,
        permissions: permissionsForTenantRole(membership.role),
      },
      tenantId,
    );
    await this.events.publishAndWait(
      authorizationContextChanged(updated.authUserId),
    );
    // A reactivation (invitation accepted) is audited as such, not as a role change.
    if (current.isActive && updated.isActive && current.role !== updated.role)
      await this.audit.record({
        tenantId,
        action: 'member.role_changed',
        target: { type: 'member', id: updated.authUserId },
        metadata: { from: current.role, to: updated.role },
      });
    return updated;
  }
}
