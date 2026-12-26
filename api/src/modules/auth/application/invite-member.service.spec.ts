import * as sentry from '@/infra/observability/sentry-reporter';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import { failingAccountAudit } from '@/modules/account-audit/testing/failing-account-audit';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { InviteMemberService } from './invite-member.service';

function build(audit: AccountAuditRecorder = new FakeAccountAudit()) {
  const membership = { authUserId: 'user-1', isActive: true };
  const membershipService = {
    listForTenant: jest.fn().mockResolvedValue([membership]),
    update: jest.fn(),
    lock: jest.fn(),
    findByUser: jest.fn((userId: string) =>
      Promise.resolve({
        authUserId: userId,
        isActive: true,
        role: userId === 'admin-1' ? 'admin' : 'viewer',
      }),
    ),
    ownerUserId: jest.fn().mockResolvedValue('owner-1'),
  };
  const apiKeyService = {
    revokeCreatedBy: jest.fn(),
    restrictCreatedBy: jest.fn(),
    revokeEachCreatedBy: jest.fn(),
  };
  let committed = false;
  const unitOfWork = {
    execute: jest.fn(async (work: () => Promise<unknown>) => {
      const result = await work();
      committed = true;
      return result;
    }),
  };
  /** Stands for the authorization cache: who has a copy of their access stored. */
  const cached = new Set<string>(['user-1']);
  const events = {
    publishAndWait: jest.fn((event: { authUserId: string }) => {
      cached.delete(event.authUserId);
      return Promise.resolve();
    }),
  };
  const invitations = { revokePendingByInviter: jest.fn() };
  const sessions = { revokeMcpAccess: jest.fn().mockResolvedValue(undefined) };
  const authUserService = {
    getUsersByIds: jest
      .fn()
      .mockResolvedValue(new Map([['user-1', { name: 'Maria Souza' }]])),
  };
  const service = new InviteMemberService(
    authUserService as never,
    membershipService as never,
    apiKeyService as never,
    audit,
    unitOfWork as never,
    events as never,
    sessions as never,
    invitations as never,
  );
  return {
    service,
    membershipService,
    apiKeyService,
    authUserService,
    audit,
    sessions,
    unitOfWork,
    events,
    invitations,
    cached,
    committed: () => committed,
  };
}

describe('InviteMemberService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('revokes the API keys a member created when the member is removed', async () => {
    const { service, membershipService, apiKeyService } = build();

    await service.removeMember('tenant-1', 'user-1');

    expect(membershipService.update).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: false }),
      'tenant-1',
    );
    expect(apiKeyService.revokeCreatedBy).toHaveBeenCalledWith(
      'tenant-1',
      'user-1',
    );
  });

  it('ends the MCP connections and sessions a member holds when removed', async () => {
    const { service, sessions } = build();
    await service.removeMember('tenant-1', 'user-1');
    expect(sessions.revokeMcpAccess).toHaveBeenCalledWith('user-1', 'tenant-1');
  });

  it('records member.removed with the member name', async () => {
    const { service, audit } = build();
    await service.removeMember('tenant-1', 'user-1');
    const events = (audit as FakeAccountAudit).events;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      tenantId: 'tenant-1',
      action: 'member.removed',
      target: { type: 'member', id: 'user-1', label: 'Maria Souza' },
    });
  });

  it('removes the member even when the name lookup fails', async () => {
    const { service, authUserService, audit } = build();
    authUserService.getUsersByIds.mockRejectedValue(new Error('db down'));
    await service.removeMember('tenant-1', 'user-1');
    expect((audit as FakeAccountAudit).events[0].target).toMatchObject({
      id: 'user-1',
      label: null,
    });
  });

  it('records nothing when the member does not exist', async () => {
    const { service, membershipService, audit } = build();
    membershipService.listForTenant.mockResolvedValue([]);
    await expect(service.removeMember('tenant-1', 'user-1')).rejects.toThrow();
    expect((audit as FakeAccountAudit).events).toHaveLength(0);
  });

  it('leaves no cached access when a request reads it before the commit', async () => {
    const f = build();
    // Another request of the removed person, served while the removal is not committed yet,
    // still reads the old membership and stores it again.
    f.membershipService.update.mockImplementation(() => {
      expect(f.committed()).toBe(false);
      f.cached.add('user-1');
      return Promise.resolve();
    });
    await f.service.removeMember('tenant-1', 'user-1');
    expect(f.cached.has('user-1')).toBe(false);
  });

  it('revokes the pending invitations of who is removed, in the same transaction', async () => {
    const f = build();
    f.invitations.revokePendingByInviter.mockImplementation(() => {
      expect(f.committed()).toBe(false);
      return Promise.resolve();
    });
    await f.service.removeMember('tenant-1', 'user-1');
    expect(f.invitations.revokePendingByInviter).toHaveBeenCalledWith(
      'tenant-1',
      'user-1',
    );
  });

  it('finishes a role change when repeated after a failure halfway', async () => {
    const f = build();
    // The role is already stored by the first attempt, which failed ending the connections.
    f.sessions.revokeMcpAccess.mockRejectedValueOnce(new Error('db down'));
    await expect(
      f.service.changeRole('tenant-1', 'admin-1', 'user-1', 'viewer'),
    ).rejects.toThrow('db down');
    await f.service.changeRole('tenant-1', 'admin-1', 'user-1', 'viewer');
    expect(f.membershipService.update).not.toHaveBeenCalled();
    expect(f.sessions.revokeMcpAccess).toHaveBeenCalledTimes(2);
    expect(f.events.publishAndWait).toHaveBeenCalledTimes(2);
    expect(f.apiKeyService.revokeEachCreatedBy).toHaveBeenCalledWith(
      'tenant-1',
      'user-1',
    );
    expect(f.apiKeyService.restrictCreatedBy).not.toHaveBeenCalled();
    expect(f.invitations.revokePendingByInviter).toHaveBeenCalledWith(
      'tenant-1',
      'user-1',
    );
  });

  it('keeps the action when the recorder fails', async () => {
    jest.spyOn(sentry, 'captureRuntimeException').mockReturnValue(undefined);
    const { service, membershipService } = build(failingAccountAudit());
    await expect(
      service.removeMember('tenant-1', 'user-1'),
    ).resolves.toBeUndefined();
    expect(membershipService.update).toHaveBeenCalled();
  });
});
