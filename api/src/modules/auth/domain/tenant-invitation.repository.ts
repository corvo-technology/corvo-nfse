import { TenantInvitation } from './tenant-invitation';

export abstract class ITenantInvitationRepository {
  abstract findPendingByEmailAndTenant(
    email: string,
    tenantId: string,
  ): Promise<TenantInvitation | null>;
  abstract findByIdAndTenantId(
    id: string,
    tenantId: string,
  ): Promise<TenantInvitation | null>;
  abstract listByTenant(tenantId: string): Promise<TenantInvitation[]>;
  /** Pending and not yet expired. */
  abstract listOpenByTenant(tenantId: string): Promise<TenantInvitation[]>;
  /** Pending, expired ones included, so an admin can still resend them. */
  abstract listPendingByTenant(tenantId: string): Promise<TenantInvitation[]>;
  /** Revokes the pending invitations this person sent in the workspace. */
  abstract revokePendingByInviter(
    tenantId: string,
    invitedByUserId: string,
  ): Promise<void>;
  /** Looks across tenants: run inside the invitation system scope. */
  abstract findByTokenHash(tokenHash: string): Promise<TenantInvitation | null>;
  /** Looks across tenants: run inside a system scope. True when a pending, unexpired invitation exists for the e-mail that was sent by a verified account with one of these e-mails. */
  abstract hasOpenInvitationForEmail(
    email: string,
    now: Date,
    inviterEmails: readonly string[],
  ): Promise<boolean>;
  /** Single-use: true only for the one caller that moves a live pending invitation to completed. */
  abstract claim(
    id: string,
    tenantId: string,
    userId: string,
    now: Date,
  ): Promise<boolean>;
  abstract save(
    invitation: TenantInvitation,
    tenantId: string,
  ): Promise<TenantInvitation>;
  abstract update(
    invitation: TenantInvitation,
    tenantId: string,
  ): Promise<TenantInvitation>;
}
