import { plainToInstance } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { AuthUserService } from '@/modules/auth/application/auth-user.service';
import type { InvitationService } from '@/modules/auth/application/invitation.service';
import type { InviteMemberService } from '@/modules/auth/application/invite-member.service';
import type { MembershipService } from '@/modules/auth/application/membership.service';
import { assertWorkspaceCreationRate } from '@/modules/auth/application/workspace-creation-limit';
import type { WorkspaceService } from '@/modules/auth/application/workspace.service';
import { TENANT_MEMBERSHIP_ROLES } from '@/modules/auth/domain/permission';
import type {
  ITenantMembershipRepository,
  TenantMembershipWithEstablishmentName,
} from '@/modules/auth/domain/tenant-membership.repository';
import { DEFAULT_WORKSPACE_NAME } from '@/modules/auth/domain/workspace-name';
import { ChangeRoleDto } from '@/modules/auth/http/change-role.dto';
import { InviteMemberDto } from '@/modules/auth/http/invite-member.dto';
import { WorkspaceNameDto } from '@/modules/auth/http/workspace.dto';
import type { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';
import {
  CONFIRM_NOTE,
  CONFIRMATION_PROPERTIES,
  previewResult,
} from './confirmation';
import { invalidInput } from './tool-input-errors';
import { McpToolError, withErrorCode } from './tool-error';

export interface WorkspaceDeps {
  workspaces: WorkspaceService;
  memberships: MembershipService;
  members: InviteMemberService;
  invitations: InvitationService;
  users: Pick<AuthUserService, 'findById'>;
  limiter: Pick<RedisRateLimiter, 'check'>;
}

const ROLES =
  'Roles: admin (everything, including the team), developer (issues invoices and manages integrations), billing (credits and payments) and viewer (read only).';
const THIS_WORKSPACE = 'Only in the workspace of this connection.';
const NAME_SCHEMA = {
  type: 'string',
  minLength: 2,
  maxLength: 60,
  description: 'Name of the workspace',
} as const;
const ROLE_SCHEMA = {
  type: 'string',
  enum: [...TENANT_MEMBERSHIP_ROLES],
  description: ROLES,
};
const MEMBER_ID_SCHEMA = {
  type: 'string',
  description: 'member id, from team_list',
} as const;

export const WORKSPACE_LIST_TOOL = {
  name: 'workspace_list',
  description:
    'List the workspaces the person belongs to, with their role in each, and which one this connection is in (current). Every other tool only works in the current one: to work in another, the person has to connect Corvo again and choose it.',
  inputSchema: { type: 'object', properties: {} },
} as const;

export const WORKSPACE_CREATE_TOOL = {
  name: 'workspace_create',
  description:
    'Create a new workspace owned by the person, with its own companies, invoices, team, plan and credits. It starts with no paid plan. In the Corvo cloud it needs a workspace with an active paid plan. This connection does NOT move to the new workspace: to use it, the person connects Corvo again and chooses it.' +
    CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: { name: NAME_SCHEMA, ...CONFIRMATION_PROPERTIES },
    required: ['name'],
  },
} as const;

export const WORKSPACE_RENAME_TOOL = {
  name: 'workspace_rename',
  description: `Rename the workspace of this connection; every member sees the name. ${THIS_WORKSPACE}${CONFIRM_NOTE}`,
  inputSchema: {
    type: 'object',
    properties: { name: NAME_SCHEMA, ...CONFIRMATION_PROPERTIES },
    required: ['name'],
  },
} as const;

export const TEAM_LIST_TOOL = {
  name: 'team_list',
  description: `List the members of the team (id, name, e-mail, role, whether they own the workspace) and the pending invitations. Administrators only. ${THIS_WORKSPACE} ${ROLES}`,
  inputSchema: {
    type: 'object',
    properties: {
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 100,
        description: 'Members per page (default 50)',
      },
      cursor: { type: 'string', description: 'next_cursor of the last page' },
    },
  },
} as const;

export const TEAM_INVITE_TOOL = {
  name: 'team_invite',
  description: `E-mail an invitation to join the team. The person only becomes a member after accepting it. Administrators only. ${THIS_WORKSPACE}${CONFIRM_NOTE}`,
  inputSchema: {
    type: 'object',
    properties: {
      email: { type: 'string', description: 'E-mail to invite' },
      name: { type: 'string', description: 'Name of the invited person' },
      role: ROLE_SCHEMA,
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['email', 'name', 'role'],
  },
} as const;

export const TEAM_MEMBER_ROLE_UPDATE_TOOL = {
  name: 'team_member_role_update',
  description: `Change the role of a member. It takes effect at once, their connected AI assistants have to be authorized again and their API keys keep at most what the new role allows. The owner's role cannot be changed, nor your own. Administrators only. ${THIS_WORKSPACE}${CONFIRM_NOTE}`,
  inputSchema: {
    type: 'object',
    properties: {
      member_id: MEMBER_ID_SCHEMA,
      role: ROLE_SCHEMA,
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['member_id', 'role'],
  },
} as const;

export const TEAM_MEMBER_REMOVE_TOOL = {
  name: 'team_member_remove',
  description: `Remove a member from the team. Their access, API keys, connected AI assistants and pending invitations end. The owner cannot be removed. Administrators only. ${THIS_WORKSPACE}${CONFIRM_NOTE}`,
  inputSchema: {
    type: 'object',
    properties: { member_id: MEMBER_ID_SCHEMA, ...CONFIRMATION_PROPERTIES },
    required: ['member_id'],
  },
} as const;

export const TEAM_INVITATION_CANCEL_TOOL = {
  name: 'team_invitation_cancel',
  description: `Cancel a pending invitation: its link stops working. Administrators only. ${THIS_WORKSPACE}${CONFIRM_NOTE}`,
  inputSchema: {
    type: 'object',
    properties: {
      invitation_id: {
        type: 'string',
        description: 'invitation id, from team_list',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['invitation_id'],
  },
} as const;

class ListInput {
  @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() cursor?: string;
}
class MemberInput {
  @IsUUID() member_id!: string;
}
class InvitationInput {
  @IsUUID() invitation_id!: string;
}

async function input<T extends object>(
  type: new () => T,
  raw: Record<string, unknown>,
): Promise<T> {
  const params = plainToInstance(type, raw);
  const errors = await validate(params);
  if (errors.length > 0) throw invalidInput(errors);
  return params;
}

const args = (raw: unknown) => (raw ?? {}) as Record<string, unknown>;

type WorkspaceDirectory = Pick<
  ITenantMembershipRepository,
  'listActiveWithEstablishmentByAuthUserAndProduct'
>;

/**
 * The name to show, by the panel's rule (web/lib/workspaces.ts): a workspace nobody named gets the
 * default one, told apart by the start of its id when the person has several.
 */
function workspaceLabel(
  tenantId: string,
  rows: TenantMembershipWithEstablishmentName[],
): string {
  const name = rows.find((row) => row.tenantId === tenantId)?.establishmentName;
  if (name) return name;
  const several = rows.filter((row) => !row.establishmentName).length > 1;
  return several
    ? `${DEFAULT_WORKSPACE_NAME} (${tenantId.slice(0, 4)})`
    : DEFAULT_WORKSPACE_NAME;
}

export function createWorkspaceListHandler(memberships: WorkspaceDirectory) {
  return async (_params: unknown, ctx: AuthContext) => {
    const rows =
      await memberships.listActiveWithEstablishmentByAuthUserAndProduct(
        ctx.authUserId,
        'corvo',
      );
    return {
      // Only the name and the role of the other workspaces: nothing to reach into them with.
      workspaces: rows.map((row) => ({
        name: workspaceLabel(row.tenantId, rows),
        role: row.role,
        current: row.tenantId === ctx.activeTenantId,
        ...(row.tenantId === ctx.activeTenantId ? { id: row.tenantId } : {}),
      })),
    };
  };
}

export function createWorkspaceCreateHandler(deps: WorkspaceDeps) {
  return async (raw: unknown, ctx: AuthContext) => {
    const { name } = await input(WorkspaceNameDto, { name: args(raw).name });
    const reconnect =
      'This connection stays in its workspace. To use the new one, the person connects Corvo again and chooses it.';
    if (args(raw).confirm !== true) {
      await withErrorCode(() =>
        deps.workspaces.assertCanCreate(ctx.authUserId),
      );
      return previewResult({
        action: 'workspace_create',
        name,
        effect: reconnect,
      });
    }
    await withErrorCode(() =>
      assertWorkspaceCreationRate(deps.limiter, ctx.authUserId),
    );
    const user = await deps.users.findById(ctx.authUserId);
    if (!user) throw new McpToolError('Sign in to Corvo again');
    const workspace = await withErrorCode(() =>
      deps.workspaces.create(user, {
        name,
        // Set by the confirmation gate: the same confirmation creates one workspace.
        creationKey: String(args(raw).idempotency_key),
      }),
    );
    return { status: 'done', done: true, workspace, message: reconnect };
  };
}

export function createWorkspaceRenameHandler(
  deps: WorkspaceDeps,
  directory: WorkspaceDirectory,
) {
  const currentName = async (ctx: AuthContext) =>
    (await deps.memberships.workspaceName(ctx.activeTenantId)) ||
    workspaceLabel(
      ctx.activeTenantId,
      await directory.listActiveWithEstablishmentByAuthUserAndProduct(
        ctx.authUserId,
        'corvo',
      ),
    );

  return async (raw: unknown, ctx: AuthContext) => {
    const { name } = await input(WorkspaceNameDto, { name: args(raw).name });
    if (args(raw).confirm !== true)
      return previewResult({
        action: 'workspace_rename',
        current_name: await currentName(ctx),
        new_name: name,
      });
    const workspace = await deps.workspaces.rename(ctx.activeTenantId, name);
    return { status: 'done', done: true, workspace };
  };
}

export function createTeamListHandler(deps: WorkspaceDeps) {
  return async (raw: unknown, ctx: AuthContext) => {
    const { limit, cursor } = await input(ListInput, args(raw));
    const page = await withErrorCode(() =>
      deps.members.listMembersPage(ctx.activeTenantId, {
        limit: limit ?? 50,
        cursor,
      }),
    );
    const invitations = await deps.invitations.listOpen(ctx.activeTenantId);
    return {
      members: page.data.map((member) => ({
        id: member.id,
        name: member.name,
        email: member.email,
        role: member.role,
        is_owner: member.isOwner,
        is_you: member.id === ctx.authUserId,
      })),
      next_cursor: page.pagination.nextCursor,
      invitations: invitations.map((invitation) => ({
        id: invitation.id,
        email: invitation.email,
        name: invitation.name,
        role: invitation.role,
        expires_at: invitation.expiresAt,
        expired: invitation.expired,
      })),
    };
  };
}

export function createTeamInviteHandler(deps: WorkspaceDeps) {
  return async (raw: unknown, ctx: AuthContext) => {
    const { email, name, role } = args(raw);
    const invite = await input(InviteMemberDto, { email, name, role });
    if (args(raw).confirm !== true) {
      const checked = await withErrorCode(() =>
        deps.invitations.checkInvite(
          ctx.activeTenantId,
          ctx.authUserId,
          invite,
        ),
      );
      return previewResult({
        action: 'team_invite',
        email: checked.email,
        name: invite.name.trim(),
        role: invite.role,
        replaces_pending_invitation: checked.pending !== null,
      });
    }
    const invitation = await withErrorCode(() =>
      deps.invitations.invite(ctx.activeTenantId, ctx.authUserId, invite),
    );
    return { status: 'done', done: true, invitation };
  };
}

export function createTeamMemberRoleUpdateHandler(deps: WorkspaceDeps) {
  return async (raw: unknown, ctx: AuthContext) => {
    const { member_id } = await input(MemberInput, {
      member_id: args(raw).member_id,
    });
    const { role } = await input(ChangeRoleDto, { role: args(raw).role });
    if (args(raw).confirm !== true) {
      const target = await withErrorCode(() =>
        deps.members.checkTarget(
          ctx.activeTenantId,
          ctx.authUserId,
          member_id,
          'change_role',
        ),
      );
      return previewResult({
        action: 'team_member_role_update',
        member: { id: target.id, name: target.name, email: target.email },
        current_role: target.role,
        new_role: role,
      });
    }
    const member = await withErrorCode(() =>
      deps.members.changeRole(
        ctx.activeTenantId,
        ctx.authUserId,
        member_id,
        role,
      ),
    );
    return { status: 'done', done: true, member };
  };
}

export function createTeamMemberRemoveHandler(deps: WorkspaceDeps) {
  return async (raw: unknown, ctx: AuthContext) => {
    const { member_id } = await input(MemberInput, {
      member_id: args(raw).member_id,
    });
    if (args(raw).confirm !== true) {
      const target = await withErrorCode(() =>
        deps.members.checkTarget(
          ctx.activeTenantId,
          ctx.authUserId,
          member_id,
          'remove',
        ),
      );
      return previewResult({
        action: 'team_member_remove',
        member: {
          id: target.id,
          name: target.name,
          email: target.email,
          role: target.role,
        },
        ...(target.isSelf
          ? { warning: 'This is you: this connection ends too.' }
          : {}),
      });
    }
    await withErrorCode(() =>
      deps.members.removeMember(ctx.activeTenantId, member_id),
    );
    return { status: 'done', done: true, removed_member_id: member_id };
  };
}

export function createTeamInvitationCancelHandler(deps: WorkspaceDeps) {
  return async (raw: unknown, ctx: AuthContext) => {
    const { invitation_id } = await input(InvitationInput, {
      invitation_id: args(raw).invitation_id,
    });
    if (args(raw).confirm !== true) {
      const invitation = (
        await deps.invitations.listOpen(ctx.activeTenantId)
      ).find((item) => item.id === invitation_id);
      if (!invitation)
        throw new McpToolError('INVITATION_NOT_FOUND: Invitation not found', {
          nothingDone: true,
        });
      return previewResult({
        action: 'team_invitation_cancel',
        invitation: {
          id: invitation.id,
          email: invitation.email,
          role: invitation.role,
        },
      });
    }
    await withErrorCode(() =>
      deps.invitations.revoke(ctx.activeTenantId, invitation_id),
    );
    return {
      status: 'done',
      done: true,
      cancelled_invitation_id: invitation_id,
    };
  };
}
