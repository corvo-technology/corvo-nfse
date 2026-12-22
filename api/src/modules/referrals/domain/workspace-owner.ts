/**
 * Which person a workspace belongs to. Today the owner's own workspace has their user id as tenant
 * id. When workspaces get an owner column, read it here and in the admin's shared-document warning
 * (`payoutsSharingDocument`), the only other place that assumes it.
 */
export function ownerUserIdOfWorkspace(tenantId: string): Promise<string> {
  return Promise.resolve(tenantId);
}
