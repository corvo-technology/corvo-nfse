import { AccountDeletionService } from './account-deletion.service';

const OWNER = 'owner-1';
const TENANT = 'tenant-1';

function setup(name: string) {
  const verify = jest.fn().mockResolvedValue({ valid: false });
  const workspace = {
    name,
    ownerUserId: OWNER,
    scheduledAt: null,
    scope: null,
  };
  const store = {
    asSystem: (run: (manager: unknown) => unknown) => run({}),
    inTenant: (_: string, run: (manager: unknown) => unknown) => run({}),
    person: () => Promise.resolve({ id: OWNER, email: 'dono@example.com' }),
    workspace: () => Promise.resolve(workspace),
    sharedWorkspaceIds: () => Promise.resolve([]),
  };
  const service = new AccountDeletionService(
    store as never,
    {} as never,
    {} as never,
    {} as never,
    { verify } as never,
    { get: () => undefined } as never,
  );
  const ask = (typed: string) =>
    service.deleteWorkspace(OWNER, TENANT, {
      name: typed,
      challengeId: 'c1',
      code: '123456',
    });
  return { ask, verify };
}

describe('confirming a deletion', () => {
  it('does not spend the code on a wrong name', async () => {
    const { ask, verify } = setup('Acme Serviços');

    await expect(ask('Acme')).rejects.toMatchObject({
      response: { code: 'DELETION_NAME_MISMATCH' },
    });
    expect(verify).not.toHaveBeenCalled();
  });

  it('goes on to the code when only case and spaces differ', async () => {
    const { ask, verify } = setup('Acme Serviços');

    await expect(ask('  acme   SERVIÇOS ')).rejects.toMatchObject({
      response: { code: 'DELETION_CODE_INVALID' },
    });
    expect(verify).toHaveBeenCalledTimes(1);
  });
});
