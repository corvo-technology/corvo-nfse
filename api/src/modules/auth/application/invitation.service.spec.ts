import {
  ConflictException,
  ForbiddenException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import * as sentry from '@/infra/observability/sentry-reporter';
import { failingAccountAudit } from '@/modules/account-audit/testing/failing-account-audit';
import { hashInvitationToken, InvitationService } from './invitation.service';
import type { TenantInvitation } from '../domain/tenant-invitation';

const TENANT = 'tenant-1';
const INVITER = 'inviter-1';
const USER = 'user-1';

function invitation(over: Partial<TenantInvitation> = {}): TenantInvitation {
  return {
    id: 'inv-1',
    tenantId: TENANT,
    email: 'maria@x.com',
    name: 'Maria',
    role: 'developer',
    permissions: [],
    status: 'pending',
    tokenHash: hashInvitationToken('good-token'),
    invitedByUserId: INVITER,
    expiresAt: new Date(Date.now() + 3_600_000),
    createdAt: new Date(Date.now() - 3_600_000),
    updatedAt: new Date(Date.now() - 3_600_000),
    ...over,
  };
}

function build(
  opts: {
    invitation?: TenantInvitation | null;
    user?: Record<string, unknown> | null;
    members?: Array<Record<string, unknown>>;
    claim?: boolean;
    pending?: TenantInvitation | null;
    open?: TenantInvitation[];
  } = {},
) {
  const invitations = {
    findPendingByEmailAndTenant: jest
      .fn()
      .mockResolvedValue(opts.pending ?? null),
    findByIdAndTenantId: jest.fn().mockResolvedValue(opts.invitation ?? null),
    listOpenByTenant: jest.fn().mockResolvedValue(opts.open ?? []),
    listPendingByTenant: jest.fn().mockResolvedValue(opts.open ?? []),
    findByTokenHash: jest.fn(async (hash: string) =>
      opts.invitation && opts.invitation.tokenHash === hash
        ? opts.invitation
        : null,
    ),
    claim: jest.fn().mockResolvedValue(opts.claim ?? true),
    save: jest.fn(async (row: TenantInvitation) => row),
    update: jest.fn(async (row: TenantInvitation) => row),
  };
  const user =
    opts.user === undefined
      ? {
          id: USER,
          email: 'Maria@X.com',
          name: 'Maria S',
          emailVerifiedAt: new Date(),
        }
      : opts.user;
  const authUsers = {
    findByEmail: jest.fn().mockResolvedValue(null),
    updateName: jest.fn().mockResolvedValue(undefined),
    findById: jest.fn(async (id: string) =>
      id === INVITER ? { id, name: 'Ana', email: 'ana@x.com' } : user,
    ),
  };
  const memberships = {
    listForTenant: jest.fn().mockResolvedValue(opts.members ?? []),
    workspaceName: jest.fn().mockResolvedValue('Estúdio Exemplo'),
    create: jest.fn(),
    update: jest.fn(),
    lock: jest.fn(),
    findByUser: jest.fn().mockResolvedValue({ isActive: true, role: 'admin' }),
  };
  const events = {
    publishBestEffort: jest.fn(),
    publishAndWait: jest.fn(),
  };
  const unitOfWork = {
    execute: jest.fn((work: () => Promise<unknown>) => work()),
  };
  const audit = new FakeAccountAudit();
  const sessions = { revokeMcpAccess: jest.fn().mockResolvedValue(undefined) };
  const signupPolicy = {
    assertMayInvite: jest.fn().mockResolvedValue(undefined),
  };
  const service = new InvitationService(
    invitations as never,
    authUsers as never,
    memberships as never,
    events as never,
    unitOfWork as never,
    audit,
    sessions as never,
    signupPolicy as never,
  );
  return {
    service,
    signupPolicy,
    invitations,
    authUsers,
    memberships,
    events,
    audit,
    sessions,
  };
}

describe('InvitationService audit', () => {
  it('records member.invited with the role only, never the e-mail or the token', async () => {
    const f = build();
    await f.service.invite(TENANT, INVITER, {
      email: 'maria@x.com',
      name: 'Maria',
      role: 'developer',
    });
    const notice = (
      (f.events.publishBestEffort.mock.calls as unknown[][])[0][0] as {
        notice: { token: string };
      }
    ).notice;
    expect(f.audit.events).toHaveLength(1);
    expect(f.audit.events[0]).toMatchObject({
      tenantId: TENANT,
      action: 'member.invited',
      target: { type: 'invitation' },
      metadata: { role: 'developer' },
    });
    const dump = JSON.stringify(f.audit.events);
    expect(dump).not.toContain('maria@x.com');
    expect(dump).not.toContain(notice.token);
  });

  it('records member.invited again when the invitation is resent', async () => {
    const f = build({ invitation: invitation() });
    await f.service.resend(TENANT, 'inv-1');
    expect(f.audit.events.map((e) => e.action)).toEqual(['member.invited']);
  });

  it('records invitation.accepted as the person who accepted', async () => {
    const f = build({ invitation: invitation() });
    await f.service.accept(USER, 'good-token');
    expect(f.audit.events).toHaveLength(1);
    expect(f.audit.events[0]).toMatchObject({
      tenantId: TENANT,
      action: 'invitation.accepted',
      actor: { type: 'user', id: USER },
      target: { type: 'member', id: USER },
      metadata: { role: 'developer' },
    });
    expect(JSON.stringify(f.audit.events)).not.toContain('maria@x.com');
  });

  it('records nothing when the person was already a member', async () => {
    const f = build({
      invitation: invitation(),
      members: [{ authUserId: USER, isActive: true }],
    });
    await f.service.accept(USER, 'good-token');
    expect(f.audit.events).toHaveLength(0);
  });

  it('keeps the action when the recorder fails', async () => {
    jest.spyOn(sentry, 'captureRuntimeException').mockReturnValue(undefined);
    const f = build();
    const failing = new InvitationService(
      f.invitations as never,
      f.authUsers as never,
      f.memberships as never,
      f.events as never,
      { execute: (work: () => Promise<unknown>) => work() } as never,
      failingAccountAudit(),
      f.sessions as never,
      f.signupPolicy as never,
    );
    await expect(
      failing.invite(TENANT, INVITER, {
        email: 'maria@x.com',
        name: 'Maria',
        role: 'developer',
      }),
    ).resolves.toMatchObject({ role: 'developer' });
  });
});

describe('InvitationService', () => {
  describe('invite', () => {
    it('stores only the token hash and sends the token by e-mail event', async () => {
      const f = build();
      const result = await f.service.invite(TENANT, INVITER, {
        email: ' Maria@X.com ',
        name: 'Maria',
        role: 'developer',
      });
      const [saved] = f.invitations.save.mock.calls[0];
      const notice = (
        (f.events.publishBestEffort.mock.calls as unknown[][])[0][0] as {
          notice: {
            token: string;
            email: string;
            kind: string;
            inviterName: string;
          };
        }
      ).notice;
      expect(saved.email).toBe('maria@x.com');
      expect(saved.status).toBe('pending');
      expect(saved.tokenHash).toBe(hashInvitationToken(notice.token));
      expect(JSON.stringify(result)).not.toContain(notice.token);
      expect(notice).toMatchObject({
        kind: 'member-invited',
        email: 'maria@x.com',
        name: 'Maria',
        inviterName: 'Ana',
      });
      expect(f.memberships.create).not.toHaveBeenCalled();
    });

    it('refuses someone who is already an active member', async () => {
      const f = build({ members: [{ authUserId: USER, isActive: true }] });
      f.authUsers.findByEmail.mockResolvedValue({ id: USER });
      await expect(
        f.service.invite(TENANT, INVITER, {
          email: 'maria@x.com',
          name: 'Maria',
          role: 'developer',
        }),
      ).rejects.toThrow(ConflictException);
      expect(f.invitations.save).not.toHaveBeenCalled();
    });

    it('allows inviting again someone who was removed', async () => {
      const f = build({ members: [{ authUserId: USER, isActive: false }] });
      f.authUsers.findByEmail.mockResolvedValue({ id: USER });
      await expect(
        f.service.invite(TENANT, INVITER, {
          email: 'maria@x.com',
          name: 'Maria',
          role: 'billing',
        }),
      ).resolves.toBeDefined();
    });

    it('replaces an older pending invitation and revokes it', async () => {
      const old = invitation({ id: 'old' });
      const f = build({ pending: old });
      await f.service.invite(TENANT, INVITER, {
        email: 'maria@x.com',
        name: 'Maria',
        role: 'developer',
      });
      expect(f.invitations.update).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'old', status: 'revoked' }),
        TENANT,
      );
    });

    it('does not resend within the cooldown', async () => {
      const f = build({ pending: invitation({ updatedAt: new Date() }) });
      await expect(
        f.service.invite(TENANT, INVITER, {
          email: 'maria@x.com',
          name: 'Maria',
          role: 'developer',
        }),
      ).rejects.toMatchObject({ status: 429 });
    });

    it('caps the number of open invitations', async () => {
      const f = build({ open: Array.from({ length: 50 }, () => invitation()) });
      await expect(
        f.service.invite(TENANT, INVITER, {
          email: 'maria@x.com',
          name: 'Maria',
          role: 'developer',
        }),
      ).rejects.toMatchObject({
        response: { code: 'INVITATION_LIMIT_REACHED' },
      });
    });
  });

  describe('accept', () => {
    it('creates the membership, closes the invitation and tells the main admin', async () => {
      const f = build({ invitation: invitation() });
      const result = await f.service.accept(USER, 'good-token');
      expect(f.invitations.claim).toHaveBeenCalledWith(
        'inv-1',
        TENANT,
        USER,
        expect.any(Date),
      );
      expect(f.memberships.create).toHaveBeenCalledWith({
        authUserId: USER,
        tenantId: TENANT,
        role: 'developer',
      });
      expect(result).toEqual({ tenantId: TENANT, role: 'developer' });
      expect(f.events.publishBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT,
          notice: expect.objectContaining({
            kind: 'member-joined',
            email: 'maria@x.com',
            role: 'developer',
          }),
        }),
      );
    });

    it('gives a new account the name the admin typed, so the team list shows it', async () => {
      const f = build({
        invitation: invitation({ name: 'Maria Souza' }),
        user: {
          id: USER,
          email: 'maria@x.com',
          name: '',
          emailVerifiedAt: new Date(),
        },
      });
      await f.service.accept(USER, 'good-token');
      expect(f.authUsers.updateName).toHaveBeenCalledWith(USER, 'Maria Souza');
    });

    it('also replaces a name that was only the start of the e-mail', async () => {
      const f = build({
        invitation: invitation({ name: 'Maria Souza' }),
        user: {
          id: USER,
          email: 'maria@x.com',
          name: 'Maria',
          emailVerifiedAt: new Date(),
        },
      });
      await f.service.accept(USER, 'good-token');
      expect(f.authUsers.updateName).toHaveBeenCalledWith(USER, 'Maria Souza');
    });

    it('keeps a name the person already chose', async () => {
      const f = build({ invitation: invitation({ name: 'Maria Souza' }) });
      await f.service.accept(USER, 'good-token');
      expect(f.authUsers.updateName).not.toHaveBeenCalled();
    });

    it('still accepts when saving the name fails', async () => {
      const f = build({
        invitation: invitation(),
        user: {
          id: USER,
          email: 'maria@x.com',
          name: '',
          emailVerifiedAt: new Date(),
        },
      });
      f.authUsers.updateName.mockRejectedValue(new Error('db down'));
      await expect(f.service.accept(USER, 'good-token')).resolves.toEqual({
        tenantId: TENANT,
        role: 'developer',
      });
    });

    it('reactivates a removed member with the invited role', async () => {
      const f = build({
        invitation: invitation({ role: 'billing' }),
        members: [
          { id: 'm1', authUserId: USER, isActive: false, role: 'developer' },
        ],
      });
      await f.service.accept(USER, 'good-token');
      expect(f.memberships.create).not.toHaveBeenCalled();
      expect(f.memberships.update).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'm1', isActive: true, role: 'billing' }),
        TENANT,
      );
    });

    it('ends the MCP connections of the old role when a removed member returns with another role', async () => {
      const f = build({
        invitation: invitation({ role: 'billing' }),
        members: [
          { id: 'm1', authUserId: USER, isActive: false, role: 'developer' },
        ],
      });
      await f.service.accept(USER, 'good-token');
      expect(f.sessions.revokeMcpAccess).toHaveBeenCalledWith(USER, TENANT);
    });

    it('keeps the MCP connections when the returning member has the same role', async () => {
      const f = build({
        invitation: invitation({ role: 'developer' }),
        members: [
          { id: 'm1', authUserId: USER, isActive: false, role: 'developer' },
        ],
      });
      await f.service.accept(USER, 'good-token');
      expect(f.sessions.revokeMcpAccess).not.toHaveBeenCalled();
    });

    it('does not notify when the user was already an active member', async () => {
      const f = build({
        invitation: invitation(),
        members: [
          { id: 'm1', authUserId: USER, isActive: true, role: 'admin' },
        ],
      });
      await f.service.accept(USER, 'good-token');
      expect(f.memberships.create).not.toHaveBeenCalled();
      expect(f.memberships.update).not.toHaveBeenCalled();
      expect(f.events.publishBestEffort).not.toHaveBeenCalled();
    });

    it('rejects an unknown token', async () => {
      const f = build({ invitation: invitation() });
      await expect(f.service.accept(USER, 'nope')).rejects.toThrow(
        NotFoundException,
      );
    });

    it.each(['completed', 'revoked', 'expired'] as const)(
      'rejects a %s invitation',
      async (status) => {
        const f = build({ invitation: invitation({ status }) });
        await expect(f.service.accept(USER, 'good-token')).rejects.toThrow(
          NotFoundException,
        );
        expect(f.memberships.create).not.toHaveBeenCalled();
      },
    );

    it('rejects an expired invitation with a clear error', async () => {
      const f = build({
        invitation: invitation({ expiresAt: new Date(Date.now() - 1000) }),
      });
      await expect(f.service.accept(USER, 'good-token')).rejects.toThrow(
        GoneException,
      );
    });

    it('rejects a signed-in user whose e-mail is not the invited one', async () => {
      const f = build({
        invitation: invitation(),
        user: { id: USER, email: 'other@x.com', emailVerifiedAt: new Date() },
      });
      await expect(f.service.accept(USER, 'good-token')).rejects.toThrow(
        ForbiddenException,
      );
      expect(f.invitations.claim).not.toHaveBeenCalled();
    });

    it('rejects an account whose e-mail was never verified', async () => {
      const f = build({
        invitation: invitation(),
        user: { id: USER, email: 'maria@x.com', emailVerifiedAt: null },
      });
      await expect(f.service.accept(USER, 'good-token')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('lets only one of two simultaneous accepts through', async () => {
      const f = build({ invitation: invitation(), claim: false });
      await expect(f.service.accept(USER, 'good-token')).rejects.toThrow(
        NotFoundException,
      );
      expect(f.memberships.create).not.toHaveBeenCalled();
    });
  });

  describe('preview', () => {
    it.each([
      ['no longer a member', { isActive: false, role: 'admin' }],
      ['no longer an admin', { isActive: true, role: 'developer' }],
    ])('refuses when the inviter is %s', async (_, inviter) => {
      const f = build({ invitation: invitation() });
      f.memberships.findByUser.mockResolvedValue(inviter);
      await expect(f.service.preview(USER, 'good-token')).rejects.toThrow(
        NotFoundException,
      );
      await expect(f.service.accept(USER, 'good-token')).rejects.toThrow(
        NotFoundException,
      );
      expect(f.invitations.claim).not.toHaveBeenCalled();
      expect(f.memberships.create).not.toHaveBeenCalled();
    });

    it('shows the role and inviter only to the invited e-mail', async () => {
      const f = build({ invitation: invitation() });
      await expect(f.service.preview(USER, 'good-token')).resolves.toEqual({
        role: 'developer',
        invitedBy: 'Ana',
        workspaceName: 'Estúdio Exemplo',
      });
      const other = build({
        invitation: invitation(),
        user: { id: USER, email: 'other@x.com', emailVerifiedAt: new Date() },
      });
      await expect(other.service.preview(USER, 'good-token')).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('resend and revoke', () => {
    it('gives a resent invitation a new token and invalidates the old one', async () => {
      const f = build({ invitation: invitation() });
      await f.service.resend(TENANT, 'inv-1');
      const saved = f.invitations.update.mock.calls[0][0];
      expect(saved.tokenHash).not.toBe(hashInvitationToken('good-token'));
      expect(f.events.publishBestEffort).toHaveBeenCalledTimes(1);
    });

    it('revokes a pending invitation', async () => {
      const f = build({ invitation: invitation() });
      await f.service.revoke(TENANT, 'inv-1');
      expect(f.invitations.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'revoked' }),
        TENANT,
      );
    });

    it('cannot revoke what is already used', async () => {
      const f = build({ invitation: invitation({ status: 'completed' }) });
      await expect(f.service.revoke(TENANT, 'inv-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  it('does not invite when the signup policy refuses', async () => {
    const f = build();
    f.signupPolicy.assertMayInvite.mockRejectedValue(
      new ForbiddenException({ code: 'SIGNUP_DISABLED' }),
    );
    await expect(
      f.service.invite(TENANT, INVITER, {
        email: 'new@x.com',
        name: 'New',
        role: 'developer',
      }),
    ).rejects.toMatchObject({ response: { code: 'SIGNUP_DISABLED' } });
    expect(f.signupPolicy.assertMayInvite).toHaveBeenCalledWith(
      INVITER,
      'new@x.com',
    );
    expect(f.invitations.save).not.toHaveBeenCalled();
    expect(f.events.publishBestEffort).not.toHaveBeenCalled();
  });
});
