/**
 * The name typed to confirm a deletion: letter case and extra spaces do not count, anything else
 * does. The dashboard applies the same rule (web/lib/workspaces.ts).
 */
const comparable = (name: string): string =>
  name.trim().replace(/\s+/g, ' ').toLowerCase();

export const matchesWorkspaceName = (typed: string, name: string): boolean =>
  comparable(typed) === comparable(name);
