import { CursorQuery } from '@/shared/http/pagination';
import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { authorizationContextChanged } from './authorization.events';
import { WorkspaceOwnerProtectedError } from '../domain/errors';
import {
  permissionsForTenantRole,
  type TenantMembershipRole,
} from '../domain/permission';
import { IAuthSessionRepository } from '../domain/auth-session.repository';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { AuthUserService } from './auth-user.service';
import { MembershipService } from './membership.service';
import { ApiKeyService } from './api-key.service';

@Injectable()
export class InviteMemberService {
  async listMembersPage(tenantId: string, options: CursorQuery) {
    const members = await this.membershipService.listPage(tenantId, options);
    const ownerId = await this.membershipService.ownerUserId(tenantId);
    const usersMap = await this.authUserService.getUsersByIds(
      members.data.map((m) => m.authUserId),
      tenantId,
    );
    return members.map((m) => ({
      id: m.authUserId,
      email: usersMap.get(m.authUserId)?.email ?? '',
      name: usersMap.get(m.authUserId)?.name ?? '',
      role: m.role,
      isOwner: m.authUserId === ownerId,
      createdAt: m.createdAt,
    }));
  }

  constructor(
    private readonly authUserService: AuthUserService,
    private readonly membershipService: MembershipService,
    private readonly apiKeyService: ApiKeyService,
    private readonly audit: AccountAuditRecorder,
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly events: ApplicationEventBus,
    @Inject(IAuthSessionRepository)
    private readonly sessions: IAuthSessionRepository,
  ) {}

  async listMembers(tenantId: string): Promise<any[]> {
    const members = await this.membershipService.listForTenant(tenantId);
    const userIds = members.map((m) => m.authUserId);
    const usersMap = await this.authUserService.getUsersByIds(
      userIds,
      tenantId,
    );

    return members.map((m) => {
      const user = usersMap.get(m.authUserId);
      return {
        id: m.authUserId,
        email: user?.email ?? '',
        name: user?.name ?? '',
        role: m.role,
        createdAt: m.createdAt,
      };
    });
  }

  /**
   * Only an admin, never on themselves or on the owner. It takes effect on the next request: the
   * member's API keys keep at most what the new role allows, and their connected assistants have
   * to be authorized again.
   */
  async changeRole(
    tenantId: string,
    actorUserId: string,
    userId: string,
    role: TenantMembershipRole,
  ): Promise<{ id: string; role: TenantMembershipRole }> {
    const changed = await this.unitOfWork.execute(async () => {
      await this.membershipService.lock(tenantId);
      // Read again under the lock: the actor may have just lost the admin role.
      const actor = await this.membershipService.findByUser(
        actorUserId,
        tenantId,
      );
      if (!actor?.isActive || actor.role !== 'admin')
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: 'Only an admin can change roles',
        });
      if (userId === actorUserId)
        throw new ForbiddenException({
          code: 'CANNOT_CHANGE_OWN_ROLE',
          message: 'You cannot change your own role',
        });
      const target = await this.membershipService.findByUser(userId, tenantId);
      if (!target?.isActive)
        throw new NotFoundException({
          code: 'MEMBER_NOT_FOUND',
          message: 'Member not found',
        });
      if ((await this.membershipService.ownerUserId(tenantId)) === userId)
        throw new WorkspaceOwnerProtectedError();
      if (target.role === role) return false;
      await this.membershipService.update(
        { ...target, role, updatedAt: new Date() },
        tenantId,
      );
      return true;
    });
    // Repeating the same role finishes a change whose follow-up failed.
    await this.apiKeyService.restrictCreatedBy(
      tenantId,
      userId,
      permissionsForTenantRole(role),
    );
    if (changed) {
      await this.sessions.revokeMcpAccess(userId, tenantId);
      // Again after commit, so no cached copy of the old role survives.
      await this.events.publishAndWait(authorizationContextChanged(userId));
    }
    return { id: userId, role };
  }

  async removeMember(tenantId: string, userId: string): Promise<void> {
    const members = await this.membershipService.listForTenant(tenantId);
    const membership = members.find((m) => m.authUserId === userId);
    if (!membership)
      throw new NotFoundException({
        code: 'MEMBER_NOT_FOUND',
        message: 'Member not found',
      });
    // The name is only a label for the trail: never let its lookup stop the removal.
    const name = await this.authUserService
      .getUsersByIds([userId], tenantId)
      .then((users) => users.get(userId)?.name)
      .catch(() => undefined);
    // Mark as inactive
    await this.membershipService.update(
      {
        ...membership,
        isActive: false,
        updatedAt: new Date(),
      },
      tenantId,
    );
    // A removed member must not keep API access through keys they created.
    await this.apiKeyService.revokeCreatedBy(tenantId, userId);
    // The same for the AI assistants (MCP) the member connected to this workspace.
    await this.sessions.revokeMcpAccess(userId, tenantId);
    await this.audit.record({
      tenantId,
      action: 'member.removed',
      target: { type: 'member', id: userId, label: name || null },
    });
  }
}
