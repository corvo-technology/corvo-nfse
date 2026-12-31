import type { AvailableTenant } from "./api";

export const WORKSPACE_NAME_MIN = 2;
export const WORKSPACE_NAME_MAX = 60;

/** The name to show. A workspace nobody named gets `unnamed`, told apart by a short id when there are several. */
export function workspaceLabel(tenant: AvailableTenant, all: AvailableTenant[], unnamed: string): string {
  if (tenant.establishmentName) return tenant.establishmentName;
  const several = all.filter((item) => !item.establishmentName).length > 1;
  return several ? `${unnamed} (${tenant.tenantId.slice(0, 4)})` : unnamed;
}

/**
 * The name typed to confirm a deletion: letter case and extra spaces do not count, anything else
 * does. The API applies the same rule (account-deletion/domain/workspace-name-match.ts).
 */
export function matchesWorkspaceName(typed: string, name: string): boolean {
  const comparable = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  return comparable(typed) === comparable(name);
}

/** One key per attempt to create, so a double click creates one workspace. Works over plain http too. */
export function newCreationKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The list page a page belongs to: its records are of one workspace only. */
export function sectionRoot(pathname: string): string {
  const [, app, section] = pathname.split("/");
  return section ? `/${app}/${section}` : `/${app}`;
}
