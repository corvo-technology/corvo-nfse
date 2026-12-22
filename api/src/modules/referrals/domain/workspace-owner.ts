/**
 * Which person a workspace belongs to. Today the owner's own workspace has their user id as tenant
 * id. This is the only place of the referral program that assumes it: when workspaces get an owner
 * column, read it here.
 */
export function ownerUserIdOfWorkspace(tenantId: string): Promise<string> {
  return Promise.resolve(tenantId);
}
