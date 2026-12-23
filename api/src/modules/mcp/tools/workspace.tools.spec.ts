import type { AuthContext } from '@/modules/auth/auth-context';
import {
  createWorkspaceListHandler,
  createWorkspaceRenameHandler,
} from './workspace.tools';

const CURRENT = '1a2b3c4d-0000-4000-8000-000000000001';
const OTHER = '9f8e7d6c-0000-4000-8000-000000000002';
const ctx = { authUserId: 'user-1', activeTenantId: CURRENT } as AuthContext;

/** The person's workspaces, the connection's one first. */
function setup(current: string, other?: string) {
  const rows = [
    { tenantId: CURRENT, establishmentName: current, role: 'admin' },
    ...(other === undefined
      ? []
      : [{ tenantId: OTHER, establishmentName: other, role: 'viewer' }]),
  ];
  const directory = {
    listActiveWithEstablishmentByAuthUserAndProduct: async () => rows as never,
  };
  const rename = createWorkspaceRenameHandler(
    { memberships: { workspaceName: async () => current } } as never,
    directory,
  );
  return {
    list: () => createWorkspaceListHandler(directory)({}, ctx),
    preview: () => rename({ name: 'Filial' }, ctx),
  };
}

describe('workspace names over MCP', () => {
  it('calls a workspace nobody named what the panel calls it', async () => {
    const { list, preview } = setup('');
    expect((await list()).workspaces).toEqual([
      { name: 'Meu workspace', role: 'admin', current: true, id: CURRENT },
    ]);
    expect(await preview()).toMatchObject({
      preview: { current_name: 'Meu workspace' },
    });
  });

  it('keeps the name a workspace has', async () => {
    const { list, preview } = setup('Matriz', '');
    expect((await list()).workspaces.map((item) => item.name)).toEqual([
      'Matriz',
      'Meu workspace',
    ]);
    expect(await preview()).toMatchObject({
      preview: { current_name: 'Matriz' },
    });
  });

  it('tells two unnamed ones apart by the start of the id only', async () => {
    const { list, preview } = setup('', '');
    expect((await list()).workspaces).toEqual([
      {
        name: 'Meu workspace (1a2b)',
        role: 'admin',
        current: true,
        id: CURRENT,
      },
      { name: 'Meu workspace (9f8e)', role: 'viewer', current: false },
    ]);
    expect(await preview()).toMatchObject({
      preview: { current_name: 'Meu workspace (1a2b)' },
    });
  });
});
