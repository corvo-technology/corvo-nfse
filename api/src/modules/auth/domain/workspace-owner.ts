/**
 * Who owns a workspace. A first workspace has the person's user id as its id, so one with no
 * owner recorded belongs to that person. The only place that knows this rule: the SQL form is
 * below, and both must say the same.
 */
export function workspaceOwnerId(workspace: {
  id: string;
  ownerUserId: string | null;
}): string {
  return workspace.ownerUserId ?? workspace.id;
}

/** True for the rows of `tenants` (under `alias`) owned by the user in `userId`. */
export function ownedWorkspaceSql(
  alias: string,
  columns: { id: string; owner: string },
  userId: string,
): string {
  return `(${alias}.${columns.owner} = ${userId} OR (${alias}.${columns.owner} IS NULL AND ${alias}.${columns.id} = ${userId}))`;
}
