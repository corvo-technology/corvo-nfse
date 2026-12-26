import {
  permissionsForTenantRole,
  TENANT_ADMIN_PERMISSIONS,
  TENANT_MEMBERSHIP_ROLES,
  type TenantMembershipRole,
  type TenantPermission,
} from './permission';

/** Role × action, one row per permission: what each role may do, in the order admin, developer, billing, viewer. */
const MATRIX: Record<TenantPermission, [0 | 1, 0 | 1, 0 | 1, 0 | 1]> = {
  'credits.view': [1, 1, 1, 1],
  'credits.manage': [1, 0, 1, 0],
  'webhooks.view': [1, 1, 1, 0],
  'webhooks.manage': [1, 1, 0, 0],
  'integrations.view': [1, 1, 0, 0],
  'integrations.manage': [1, 1, 0, 0],
  'api_keys.manage': [1, 1, 0, 0],
  'settings.manage': [1, 0, 0, 0],
  'billing.view': [1, 1, 1, 1],
  'billing.payments.view': [1, 1, 1, 0],
  'billing.manage': [1, 0, 1, 0],
  'nfse.companies.view': [1, 1, 1, 1],
  'nfse.companies.manage': [1, 1, 0, 0],
  'nfse.certificates.view': [1, 1, 0, 0],
  'nfse.certificates.manage': [1, 0, 0, 0],
  'nfse.invoices.view': [1, 1, 1, 1],
  'nfse.invoices.issue': [1, 1, 0, 0],
  'nfe.documents.view': [1, 1, 1, 1],
  'nfe.documents.issue': [1, 1, 0, 0],
  'nfe.documents.manage': [1, 1, 0, 0],
};

const COLUMNS: TenantMembershipRole[] = [
  'admin',
  'developer',
  'billing',
  'viewer',
];

describe('role × permission', () => {
  it('has a row for every permission and a column for every role', () => {
    expect(Object.keys(MATRIX).sort()).toEqual(
      [...TENANT_ADMIN_PERMISSIONS].sort(),
    );
    expect([...COLUMNS].sort()).toEqual([...TENANT_MEMBERSHIP_ROLES].sort());
  });

  it.each(Object.entries(MATRIX))('%s', (permission, expected) => {
    expect(
      COLUMNS.map((role) =>
        permissionsForTenantRole(role).includes(permission as TenantPermission)
          ? 1
          : 0,
      ),
    ).toEqual(expected);
  });
});
