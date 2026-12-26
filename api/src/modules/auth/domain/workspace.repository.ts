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
  /** Credit the one-time welcome notes together with the workspace. */
  grantWelcomeNotes: boolean;
}

export interface OwnedPlan {
  tenantId: string;
  planSlug: string;
  status: string | null;
  paidUntil: Date | null;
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
  /** Plan and payment state of every workspace the person owns and still belongs to. */
  abstract ownedPlans(ownerUserId: string): Promise<OwnedPlan[]>;
  /** Renames the workspace in scope. */
  abstract rename(tenantId: string, name: string): Promise<void>;
}
