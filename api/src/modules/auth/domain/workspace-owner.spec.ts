import { ownedWorkspaceSql, workspaceOwnerId } from './workspace-owner';

describe('workspace owner', () => {
  it('is the recorded owner', () => {
    expect(workspaceOwnerId({ id: 'w', ownerUserId: 'u' })).toBe('u');
  });

  it('without one, is the person whose id the workspace has', () => {
    expect(workspaceOwnerId({ id: 'u', ownerUserId: null })).toBe('u');
  });

  it('says the same in SQL', () => {
    expect(
      ownedWorkspaceSql('t', { id: 'id', owner: 'owner_user_id' }, ':me'),
    ).toBe(
      '(t.owner_user_id = :me OR (t.owner_user_id IS NULL AND t.id = :me))',
    );
  });
});
