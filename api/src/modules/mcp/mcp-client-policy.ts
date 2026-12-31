import { IS_SELF_HOSTED } from '@/shared/deployment-mode';
import {
  permissionsForTenantRole,
  type TenantMembershipRole,
  type TenantPermission,
} from '../auth/domain/permission';

/** The pre-registered first-party OAuth client. */
export const MCP_CLIENT_ID = 'corvo-mcp';
/** Clients created through dynamic registration (RFC 7591) get this prefix. */
export const MCP_DYNAMIC_CLIENT_PREFIX = 'corvo-mcp-';
export const MCP_SCOPES = ['nfse:read', 'nfse:write'] as const;
/** Extra scopes the person ticks (unchecked) on the consent screen. */
export const MCP_OPTIONAL_SCOPES = [
  'nfse:certificates',
  'billing:purchase',
] as const;
/**
 * Money and people. Unlike the other optional scopes, the consent screen only offers them when the
 * client asks, so no connection gets them by default.
 */
export const MCP_ACCOUNT_SCOPES = [
  'referral:read',
  'referral:write',
  'workspace:read',
  'workspace:manage',
] as const;
export const MCP_CLIENT_ID_PATTERN = /^corvo-mcp(-[A-Za-z0-9_-]{8,40})?$/;

export function isMcpClientId(clientId: string): boolean {
  return MCP_CLIENT_ID_PATTERN.test(clientId);
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const FORBIDDEN_SCHEMES = new Set([
  'javascript:',
  'data:',
  'file:',
  'vbscript:',
  'about:',
  'blob:',
  'ftp:',
]);

function parse(uri: string): URL | null {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

/**
 * Redirect URIs accepted at registration: https, loopback http (any port,
 * RFC 8252 §7.3) or a private-use scheme such as `cursor://...` (§7.1).
 * Fragments and embedded credentials are never allowed.
 */
export function isAcceptableRedirectUri(uri: string): boolean {
  if (uri.length > 500) return false;
  const url = parse(uri);
  if (!url || url.hash || url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return LOOPBACK_HOSTS.has(url.hostname);
  return !FORBIDDEN_SCHEMES.has(url.protocol) && url.protocol.length > 2;
}

/**
 * Exact match against a registered URI, except loopback redirects where the
 * port may differ (the client picks a free port per login).
 */
export function matchesRegisteredRedirectUri(
  registered: readonly string[],
  requested: string,
): boolean {
  if (registered.includes(requested)) return true;
  const target = parse(requested);
  if (!target || target.protocol !== 'http:') return false;
  if (!LOOPBACK_HOSTS.has(target.hostname)) return false;
  return registered.some((candidate) => {
    const url = parse(candidate);
    return (
      url !== null &&
      url.protocol === 'http:' &&
      url.hostname === target.hostname &&
      url.pathname === target.pathname &&
      url.search === target.search
    );
  });
}

export const SCOPE_DESCRIPTIONS: Record<string, string> = {
  'nfse:read': 'Consultar empresas, notas, cálculo fiscal e cotas',
  'nfse:write': 'Criar empresas, emitir e cancelar notas fiscais',
  'nfse:certificates': 'Enviar o certificado digital da empresa',
  'nfe:read': 'Consultar NF-e e configurações de NF-e da empresa',
  'nfe:write': 'Emitir NF-e',
  'nfe:manage': 'Cancelar, corrigir e inutilizar NF-e',
  'billing:purchase':
    'Gerar cobranças de créditos (Pix ou cartão). O pagamento é sempre feito por você.',
  'referral:read':
    'Ver o programa de indicação: seu link, saldo, indicados, comissões e saques',
  'referral:write': 'Criar seu link de indicação e pedir saques por Pix',
  'workspace:read':
    'Ver seus workspaces e a equipe deste workspace (nomes, e-mails e papéis)',
  'workspace:manage':
    'Criar workspaces, renomear este e administrar a equipe (convidar, mudar papel e remover)',
};

/**
 * One member permission, or a rule about the membership itself: `member` is any active member and
 * `member.write` any active member who is not read-only.
 */
export type MemberRule = TenantPermission | 'member' | 'member.write';

export function roleAllows(
  role: TenantMembershipRole,
  rule: MemberRule,
): boolean {
  if (rule === 'member') return true;
  if (rule === 'member.write') return role !== 'viewer';
  return permissionsForTenantRole(role).includes(rule);
}

/** Member permission needed to hold each scope. */
export const SCOPE_PERMISSION: Record<string, MemberRule> = {
  'nfse:read': 'nfse.invoices.view',
  'nfse:write': 'nfse.invoices.issue',
  'nfse:certificates': 'nfse.certificates.manage',
  'nfe:read': 'nfe.documents.view',
  'nfe:write': 'nfe.documents.issue',
  'nfe:manage': 'nfe.documents.manage',
  'billing:purchase': 'billing.manage',
  'referral:read': 'member',
  'referral:write': 'member.write',
  'workspace:read': 'member',
  'workspace:manage': 'settings.manage',
};

/** Optional scopes this deployment offers (no purchases when self-hosted). */
export function offeredOptionalScopes(
  selfHosted: boolean = IS_SELF_HOSTED,
): string[] {
  return MCP_OPTIONAL_SCOPES.filter(
    (scope) => !(selfHosted && scope === 'billing:purchase'),
  );
}

/** Account scopes this deployment offers: the referral ones only while the program is on. */
export function offeredAccountScopes(referrals: boolean): string[] {
  return MCP_ACCOUNT_SCOPES.filter(
    (scope) => referrals || !scope.startsWith('referral:'),
  );
}

export function supportedScopes(
  selfHosted: boolean = IS_SELF_HOSTED,
  referrals = false,
): string[] {
  return [
    ...MCP_SCOPES,
    ...offeredOptionalScopes(selfHosted),
    ...offeredAccountScopes(referrals),
  ];
}

export function missingScopeMessage(scope: string): string {
  return `Esta conexão não tem permissão para: ${SCOPE_DESCRIPTIONS[scope] ?? scope}. Peça para a pessoa conectar a Corvo de novo e marcar essa opção na tela Autorizar Corvo.`;
}

export function missingMemberPermissionMessage(permission: MemberRule): string {
  return `Seu papel nesta conta não permite esta ação (${permission}). Peça a um administrador da conta.`;
}

/** Keeps only known scopes, preserving order and removing duplicates. */
export function parseScopes(scope: string): string[] {
  const known = new Set<string>([
    ...MCP_SCOPES,
    ...MCP_OPTIONAL_SCOPES,
    ...MCP_ACCOUNT_SCOPES,
  ]);
  return [...new Set(scope.split(/\s+/).filter((name) => known.has(name)))];
}

/** One permission, or a list of which any one is enough (same rule as `@RequirePermission([...])`). */
export type MemberPermission = MemberRule | readonly MemberRule[];

const NFSE_VIEW = 'nfse.invoices.view';
const NFSE_ISSUE = 'nfse.invoices.issue';
const NFE_VIEW = 'nfe.documents.view';
const NFE_ISSUE = 'nfe.documents.issue';
const NFE_MANAGE = 'nfe.documents.manage';
const VIEW_ANY = [NFSE_VIEW, NFE_VIEW] as const;
const ISSUE_ANY = [NFSE_ISSUE, NFE_ISSUE] as const;

/**
 * The member permission the HTTP route of each tool needs. It is checked against the member's
 * live role on every call, so a role change or a removal takes effect at once, whatever scopes
 * the connection was granted. Every registered tool must be listed here (a test enforces it).
 */
export const TOOL_MEMBER_PERMISSION: Readonly<
  Record<string, MemberPermission>
> = {
  accountant_package_send: 'nfse.companies.manage',
  billing_usage: 'billing.view',
  certificate_list: 'nfse.certificates.view',
  certificate_replace: 'nfse.certificates.manage',
  certificate_upload: 'nfse.certificates.manage',
  cnpj_lookup: ['nfse.companies.manage', NFSE_ISSUE, NFE_ISSUE],
  company_create: 'nfse.companies.manage',
  company_create_batch: 'nfse.companies.manage',
  company_fiscal_status: 'nfse.companies.view',
  company_get: 'nfse.companies.view',
  company_list: 'nfse.companies.view',
  company_numbering_check: 'nfse.companies.manage',
  company_update: 'nfse.companies.manage',
  mei_limit_get: 'nfse.companies.view',
  mei_limit_set_manual_revenue: 'nfse.companies.manage',
  credits_balance: 'credits.view',
  credits_purchase: 'billing.manage',
  customer_delete: ISSUE_ANY,
  customer_list: [NFSE_VIEW, NFE_ISSUE],
  customer_update: ISSUE_ANY,
  import_create: NFSE_ISSUE,
  import_discard: NFSE_ISSUE,
  import_emit: NFSE_ISSUE,
  import_fix_row: NFSE_ISSUE,
  import_get: NFSE_VIEW,
  import_list: NFSE_VIEW,
  import_rows: NFSE_VIEW,
  invoices_overview: NFSE_VIEW,
  nfe_correct: NFE_MANAGE,
  nfe_inutilize: NFE_MANAGE,
  nfe_marketplace_list: NFE_VIEW,
  nfe_number_gaps: NFE_VIEW,
  nfe_repeat: NFE_ISSUE,
  nfe_settings_get: NFE_VIEW,
  nfe_settings_update: NFE_MANAGE,
  nfe_validate: NFE_ISSUE,
  nfse_calculate: ISSUE_ANY,
  nfse_cancel: [NFSE_ISSUE, NFE_MANAGE],
  nfse_download_pdf: VIEW_ANY,
  nfse_email_resend: ISSUE_ANY,
  nfse_get: VIEW_ANY,
  nfse_get_download_url: VIEW_ANY,
  nfse_get_package_url: NFSE_VIEW,
  nfse_issue: ISSUE_ANY,
  nfse_issue_batch: NFSE_ISSUE,
  nfse_list: VIEW_ANY,
  nfse_query: NFSE_VIEW,
  nfse_repeat: NFSE_ISSUE,
  nfse_review: [NFSE_ISSUE, NFE_MANAGE],
  nfse_substitute: NFSE_ISSUE,
  payment_status: 'billing.manage',
  referral_link_create: 'member.write',
  referral_list: 'member',
  referral_payout_code: 'member.write',
  referral_payout_request: 'member.write',
  referral_summary: 'member',
  roadmap_like: VIEW_ANY,
  roadmap_list: VIEW_ANY,
  roadmap_suggest: VIEW_ANY,
  schedule_cancel: ISSUE_ANY,
  schedule_get: VIEW_ANY,
  schedule_list: VIEW_ANY,
  schedule_pause: ISSUE_ANY,
  schedule_resume: ISSUE_ANY,
  schedule_runs: VIEW_ANY,
  schedule_update: ISSUE_ANY,
  service_favorite_create: ISSUE_ANY,
  service_favorite_create_batch: ISSUE_ANY,
  service_favorite_delete: ISSUE_ANY,
  service_favorite_list: VIEW_ANY,
  service_favorite_update: ISSUE_ANY,
  service_profile_create: 'nfse.companies.manage',
  service_profile_list: 'nfse.companies.view',
  service_profile_update: 'nfse.companies.manage',
  team_invitation_cancel: 'settings.manage',
  team_invite: 'settings.manage',
  team_list: 'settings.manage',
  team_member_remove: 'settings.manage',
  team_member_role_update: 'settings.manage',
  webhook_deliveries_list: 'webhooks.view',
  webhook_delivery_retry: 'webhooks.manage',
  workspace_create: 'settings.manage',
  workspace_list: 'member',
  workspace_rename: 'settings.manage',
  workspace_settings_update: 'settings.manage',
};

/** The permission of a tool; an unlisted tool fails at startup instead of running unchecked. */
export function toolPermission(tool: { name: string }): MemberPermission {
  const permission = TOOL_MEMBER_PERMISSION[tool.name];
  if (!permission)
    throw new Error(`MCP tool ${tool.name} has no member permission`);
  return permission;
}
