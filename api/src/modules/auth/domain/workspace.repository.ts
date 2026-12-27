import type { TenantPermission, TenantMembershipRole } from './permission';

export interface NewWorkspace {
  tenantId: string;
  authUserId: string;
  planId: string;
  billingEmail: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  role: TenantMembershipRole;
  permissions: TenantPermission[];
  /** Who owns the workspace; defaults to nobody only for legacy rows. */
  ownerUserId: string;
  /** Null for the first workspace, which a person did not name. */
  name?: string;
  /** Idempotency key of the creation request. */
  creationKey?: string;
  /** Set for a workspace that spends another one's plan. */
  billingTenantId?: string;
  /** The API caller's reference, unique among the payer's workspaces. */
  externalId?: string;
  monthlyNoteLimit?: number | null;
  /** Credit the one-time welcome notes together with the workspace. */
  grantWelcomeNotes: boolean;
}

export interface OwnedPlan {
  tenantId: string;
  planSlug: string;
  status: string | null;
  paidUntil: Date | null;
  planName?: string;
}

/** Where a workspace's notes come from. */
export interface WorkspacePayer {
  tenantId: string;
  /** Set when the payer is waiting to be erased. */
  deletionScheduledAt: Date | null;
}

export abstract class IWorkspaceRepository {
  /** Requires an active unit of work; serializes bootstrap for this account. */
  abstract lockUser(userId: string): Promise<void>;
  abstract memberships(
    userId: string,
  ): Promise<Array<{ isActive: boolean; tenantId: string }>>;
  abstract freePlanId(): Promise<string>;
  /** The single plan of a self-hosted instance. */
  abstract selfHostedPlanId(): Promise<string>;
  /** Atomically claims the one-time welcome notes for this person; false if already claimed. */
  abstract claimWelcomeNotes(
    emailKey: string,
    tenantId: string,
  ): Promise<boolean>;
  abstract create(workspace: NewWorkspace): Promise<void>;
  /** The workspace this person already created with the same key, if any. */
  abstract findByCreationKey(
    ownerUserId: string,
    creationKey: string,
  ): Promise<{ id: string; name: string | null } | null>;
  /** Who owns the workspace (see `workspaceOwnerId`). Needs a system scope. */
  abstract ownerOf(tenantId: string): Promise<string>;
  /** The payer's workspace with this reference, if any. Needs a system scope. */
  abstract findShared(
    payerId: string,
    externalId: string,
  ): Promise<{ id: string } | null>;
  /** Plan and payment state of every workspace the person owns and still belongs to. */
  abstract ownedPlans(ownerUserId: string): Promise<OwnedPlan[]>;
  /**
   * The workspace that pays for this one: itself, or its payer when it is shared. Locks the payer's
   * row until the transaction ends, so a deletion request waits. Needs a system scope.
   */
  abstract lockPayer(tenantId: string): Promise<WorkspacePayer>;
  /** The payer of each of these workspaces that is shared. Needs a system scope. */
  abstract payersOf(tenantIds: string[]): Promise<Map<string, string>>;
  /** Renames the workspace in scope. */
  abstract rename(tenantId: string, name: string): Promise<void>;
}
