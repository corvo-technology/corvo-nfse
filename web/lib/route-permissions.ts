/**
 * Which permission opens each dashboard page. The API enforces the same permissions on every call;
 * this table only keeps the screens in step so a member is never sent to a page that would just fail.
 * The menu and the page guard both read it, so they cannot drift apart.
 *
 * Pages that are not listed (the overview, AI agents, the roadmap and referrals, which are the person's own) are open to every member: each shows only
 * what the member's permissions allow.
 */
type Rule = readonly [prefix: string, permission: string | readonly string[], exact?: "exact"];

const ROUTE_PERMISSIONS: ReadonlyArray<Rule> = [
  // More specific paths first: the first match wins.
  ["/app/nfe/new", "nfe.documents.issue"],
  ["/app/nfe/number-gaps", "nfe.documents.view"],
  ["/app/nfe", "nfe.documents.view"],
  ["/app/products/new", "nfe.documents.issue"],
  ["/app/products/import", "nfe.documents.issue"],
  ["/app/products", "nfe.documents.view"],
  ["/app/invoices/new", "nfse.invoices.issue"],
  ["/app/invoices/import", "nfse.invoices.issue"],
  // The list and the chooser serve both kinds of note: either permission opens them.
  ["/app/invoices/choose", ["nfse.invoices.issue", "nfe.documents.issue"]],
  ["/app/invoices", ["nfse.invoices.view", "nfe.documents.view"], "exact"],
  ["/app/invoices", "nfse.invoices.view"],
  ["/app/schedules", "nfse.invoices.view"],
  ["/app/customers", "nfse.invoices.view"],
  ["/app/companies", "nfse.companies.view"],
  ["/app/integrations/new", "integrations.manage"],
  ["/app/integrations", "integrations.view"],
  ["/app/webhooks", "webhooks.view"],
  ["/app/api-keys", "api_keys.manage"],
  ["/app/billing", "billing.payments.view"],
  ["/app/members", "settings.manage"],
  ["/app/settings/audit", "settings.manage"],
  ["/app/settings", "billing.view"],
];

/**
 * The platform admin pages need no tenant permission on purpose: access is decided only by the
 * server-side admin gate (app/(dashboard)/app/admin/layout.tsx), never by a member's role.
 */
export function isPlatformAdminPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, "");
  return path === "/app/admin" || path.startsWith("/app/admin/");
}

/** The permissions that open a page (any one is enough), or null when every member may open it. */
export function permissionsForPath(pathname: string): readonly string[] | null {
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  for (const [prefix, permission, exact] of ROUTE_PERMISSIONS) {
    if (path === prefix || (!exact && path.startsWith(`${prefix}/`))) return typeof permission === "string" ? [permission] : permission;
  }
  return null;
}

/** The main permission of a page, or null when every member may open it. */
export function permissionForPath(pathname: string): string | null {
  return permissionsForPath(pathname)?.[0] ?? null;
}

/** True when the member may open the page. */
export function canOpenPath(pathname: string, can: (permission: string) => boolean): boolean {
  const permissions = permissionsForPath(pathname);
  return permissions === null || permissions.some((permission) => can(permission));
}

/** Every rule, for tests that keep the table honest. */
export const ROUTE_PERMISSION_RULES = ROUTE_PERMISSIONS;

/** The section a page inside it belongs to (`/app/companies/abc` is in `/app/companies`): the longest listed prefix. The overview and the admin pages are never a parent. */
export function parentSection(pathname: string, sections: readonly string[]): string | undefined {
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, "");
  if (path.startsWith("/app/admin/")) return undefined;
  return sections.filter((section) => section !== "/app" && path.startsWith(`${section}/`)).sort((a, b) => b.length - a.length)[0];
}
