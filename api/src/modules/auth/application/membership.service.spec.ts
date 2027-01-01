import * as sentry from '@/infra/observability/sentry-reporter';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import { failingAccountAudit } from '@/modules/account-audit/testing/failing-account-audit';
import {
  LastTenantAdminError,
  WorkspaceOwnerProtectedError,
} from '../domain/errors';
import { ITenantMembershipRepository } from '../domain/tenant-membership.repository';
import { makeMembership } from './auth-test-fixtures';
import { MembershipService } from './membership.service';

function setup(audit: AccountAuditRecorder = new FakeAccountAudit()) {
  const repository: jest.Mocked<ITenantMembershipRepository> = {
    findByIdAndTenantId: jest.fn(),
    findByAuthUserAndTenant: jest.fn(),
    listActiveByAuthUser: jest.fn(),
    listActiveByAuthUserAndProduct: jest.fn(),
    listActiveWithEstablishmentByAuthUserAndProduct: jest.fn(),
    findByAuthUserTenantAndProduct: jest.fn(),
    listActiveByTenant: jest.fn(),
    listPage: jest.fn(),
    listByTenant: jest.fn(),
    ownerUserId: jest.fn(),
    lockMembers: jest.fn(),
    workspaceName: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
  };
  const events = { publishAndWait: jest.fn().mockResolvedValue(undefined) };
  return {
    repository,
    events,
    audit: audit as FakeAccountAudit,
    service: new MembershipService(repository, events as never, audit, {
      execute: <T>(work: () => Promise<T>) => work(),
      afterCommit: (callback: () => void | Promise<void>) =>
        Promise.resolve(callback()),
    }),
  };
}

describe(MembershipService.name, () => {
  it('persists canonical permissions and invalidates the member context', async () => {
    const { service, repository, events } = setup();
    repository.save.mockImplementation(async (membership) => membership);

    const membership = await service.create({
      authUserId: 'auth-1',
      tenantId: 'tenant-1',
      role: 'developer',
    });

    expect(membership.permissions).toContain('webhooks.manage');
    expect(membership.permissions).not.toContain('settings.manage');
    expect(events.publishAndWait).toHaveBeenCalledWith(
      expect.objectContaining({ authUserId: 'auth-1' }),
    );
  });

  it('does not permit removal of the last active tenant admin', async () => {
    const { service, repository } = setup();
    const admin = makeMembership({ role: 'admin' });
    repository.findByIdAndTenantId.mockResolvedValue(admin);
    repository.listActiveByTenant.mockResolvedValue([admin]);

    await expect(
      service.update({ ...admin, isActive: false }, admin.tenantId),
    ).rejects.toThrow(LastTenantAdminError);
  });

  it.each([
    ['removal', { isActive: false }],
    ['demotion', { role: 'developer' as const }],
  ])('does not permit the %s of the workspace owner', async (_, change) => {
    const { service, repository } = setup();
    const owner = makeMembership({ role: 'admin' });
    const other = makeMembership({ role: 'admin', authUserId: 'other' });
    repository.findByIdAndTenantId.mockResolvedValue(owner);
    repository.listActiveByTenant.mockResolvedValue([owner, other]);
    repository.ownerUserId.mockResolvedValue(owner.authUserId);

    await expect(
      service.update({ ...owner, ...change }, owner.tenantId),
    ).rejects.toThrow(WorkspaceOwnerProtectedError);
    expect(repository.update).not.toHaveBeenCalled();
  });

  describe('audit', () => {
    afterEach(() => jest.restoreAllMocks());

    it('records member.role_changed with the old and the new role', async () => {
      const { service, repository, audit } = setup();
      const member = makeMembership({ role: 'developer', isActive: true });
      repository.findByIdAndTenantId.mockResolvedValue(member);
      repository.update.mockImplementation(async (m) => m);

      await service.update({ ...member, role: 'admin' }, member.tenantId);

      expect(audit.events).toHaveLength(1);
      expect(audit.events[0]).toMatchObject({
        tenantId: member.tenantId,
        action: 'member.role_changed',
        target: { type: 'member', id: member.authUserId },
        metadata: { from: 'developer', to: 'admin' },
      });
    });

    it('records nothing when the role did not change', async () => {
      const { service, repository, audit } = setup();
      const member = makeMembership({ role: 'developer', isActive: true });
      repository.findByIdAndTenantId.mockResolvedValue(member);
      repository.update.mockImplementation(async (m) => m);
      await service.update(
        { ...member, updatedAt: new Date() },
        member.tenantId,
      );
      expect(audit.events).toHaveLength(0);
    });

    it('does not call a reactivation a role change', async () => {
      const { service, repository, audit } = setup();
      const member = makeMembership({ role: 'developer', isActive: false });
      repository.findByIdAndTenantId.mockResolvedValue(member);
      repository.update.mockImplementation(async (m) => m);
      await service.update(
        { ...member, role: 'admin', isActive: true },
        member.tenantId,
      );
      expect(audit.events).toHaveLength(0);
    });

    it('keeps the action when the recorder fails', async () => {
      jest.spyOn(sentry, 'captureRuntimeException').mockReturnValue(undefined);
      const { service, repository } = setup(failingAccountAudit());
      const member = makeMembership({ role: 'developer', isActive: true });
      repository.findByIdAndTenantId.mockResolvedValue(member);
      repository.update.mockImplementation(async (m) => m);
      await expect(
        service.update({ ...member, role: 'admin' }, member.tenantId),
      ).resolves.toMatchObject({ role: 'admin' });
    });
  });
});
