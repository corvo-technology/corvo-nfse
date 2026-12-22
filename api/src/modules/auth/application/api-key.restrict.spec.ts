import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import type { ApiKey, ApiKeyScope } from '../domain/api-key';
import {
  permissionsForTenantRole,
  type TenantMembershipRole,
} from '../domain/permission';
import { ApiKeyService } from './api-key.service';

const key = (scope: ApiKeyScope, createdByUserId = 'user-1') =>
  ({ id: scope, tenantId: 't', scope, createdByUserId }) as ApiKey;

async function restrict(role: TenantMembershipRole, keys: ApiKey[]) {
  const repository = {
    findByTenantId: jest.fn().mockResolvedValue(keys),
    findByIdAndTenantId: jest.fn((id: string) =>
      Promise.resolve(keys.find((k) => k.id === id)),
    ),
    save: jest.fn(),
    remove: jest.fn(),
  };
  const service = new ApiKeyService(
    repository as never,
    {} as never,
    new FakeAccountAudit(),
  );
  await service.restrictCreatedBy(
    't',
    'user-1',
    permissionsForTenantRole(role),
  );
  return repository;
}

describe('ApiKeyService.restrictCreatedBy', () => {
  it.each([
    ['viewer', 'full_access', 'invoices_view'],
    ['viewer', 'invoices_read_write', 'invoices_view'],
    ['billing', 'full_access', 'invoices_view'],
    ['developer', 'full_access', 'invoices_read_write'],
  ] as const)('as %s, a %s key becomes %s', async (role, from, to) => {
    const repository = await restrict(role, [key(from)]);
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({ scope: to }),
      't',
    );
  });

  it('revokes a key that no narrower scope can keep', async () => {
    const repository = await restrict('viewer', [key('invoices_issue')]);
    expect(repository.remove).toHaveBeenCalled();
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('leaves alone what fits, and the keys of other people', async () => {
    const repository = await restrict('viewer', [
      key('invoices_view'),
      key('full_access', 'someone-else'),
    ]);
    expect(repository.save).not.toHaveBeenCalled();
    expect(repository.remove).not.toHaveBeenCalled();
  });
});
