import { Injectable } from '@nestjs/common';
import { MembershipService } from '@/modules/auth/application/membership.service';
import { AuthUserService } from '@/modules/auth/application/auth-user.service';
import type { AuthUser } from '@/modules/auth/domain/auth-user';
import { DEFAULT_WORKSPACE_NAME } from '@/modules/auth/domain/workspace-name';

/** Only these members receive billing and scheduling warnings. */
const RECIPIENT_ROLES = new Set(['admin', 'billing']);
const ADMIN_ROLES = new Set(['admin']);

/** Who to tell about money and scheduling problems of a workspace. */
@Injectable()
export class TenantRecipientsService {
  constructor(
    private readonly memberships: MembershipService,
    private readonly users: AuthUserService,
  ) {}

  /** Active admin and billing members' e-mails, lower-cased, without duplicates. */
  async emailsFor(tenantId: string): Promise<string[]> {
    return this.emailsWithRoles(tenantId, RECIPIENT_ROLES);
  }

  /** Active admins only: security notices (API keys, connected apps). */
  async adminEmailsFor(tenantId: string): Promise<string[]> {
    return this.emailsWithRoles(tenantId, ADMIN_ROLES);
  }

  /**
   * The workspace's main admin: its owner.
   * If that account is no longer an active admin, every active admin is told instead.
   */
  async ownerEmailsFor(tenantId: string): Promise<string[]> {
    return (await this.ownerUsersFor(tenantId)).map((user) =>
      user.email.trim().toLowerCase(),
    );
  }

  /** Same people as `ownerEmailsFor`, with their account (name and e-mail preferences). */
  async ownerUsersFor(tenantId: string): Promise<AuthUser[]> {
    const ownerId = await this.memberships.ownerUserId(tenantId);
    const members = await this.memberships.listForTenant(tenantId);
    const owner = members.find(
      (member) =>
        member.authUserId === ownerId &&
        member.isActive &&
        member.role === 'admin',
    );
    if (owner) {
      const user = (
        await this.users.getUsersByIds([owner.authUserId], tenantId)
      ).get(owner.authUserId);
      if (user?.email?.trim()) return [user];
    }
    return this.usersWithRoles(tenantId, ADMIN_ROLES);
  }

  /** A workspace someone created besides their first one (whose id is their user id). */
  async isAdditionalWorkspace(tenantId: string): Promise<boolean> {
    const ownerId = await this.memberships.ownerUserId(tenantId);
    return ownerId !== null && ownerId !== tenantId;
  }

  /** The workspace's name, and which of these people need it: the ones with more than one. */
  async workspaceLabelFor(
    tenantId: string,
    users: AuthUser[],
  ): Promise<{ name: string; readerIds: Set<string> }> {
    const readerIds = new Set<string>();
    for (const user of users)
      if ((await this.memberships.activeWorkspaceCount(user.id)) > 1)
        readerIds.add(user.id);
    const name =
      readerIds.size > 0
        ? await this.memberships.workspaceName(tenantId)
        : null;
    return { name: name || DEFAULT_WORKSPACE_NAME, readerIds };
  }

  private async emailsWithRoles(
    tenantId: string,
    roles: Set<string>,
  ): Promise<string[]> {
    const users = await this.usersWithRoles(tenantId, roles);
    return [...new Set(users.map((user) => user.email.trim().toLowerCase()))];
  }

  private async usersWithRoles(
    tenantId: string,
    roles: Set<string>,
  ): Promise<AuthUser[]> {
    const members = (await this.memberships.listForTenant(tenantId)).filter(
      (member) => member.isActive && roles.has(member.role),
    );
    if (members.length === 0) return [];
    const users = await this.users.getUsersByIds(
      members.map((member) => member.authUserId),
      tenantId,
    );
    const seen = new Set<string>();
    return members.flatMap((member) => {
      const user = users.get(member.authUserId);
      const address = user?.email?.trim().toLowerCase();
      if (!user || !address || seen.has(address)) return [];
      seen.add(address);
      return [user];
    });
  }
}
