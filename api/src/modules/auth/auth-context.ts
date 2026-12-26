import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
export type UserRole =
  'admin' | 'manager' | 'professional' | 'developer' | 'billing' | 'viewer';

export type AuthorizationPrincipal = 'tenant_member' | 'api_key';

export type AvailableTenant = {
  tenantId: string;
  membershipId: string;
  role: UserRole;
  establishmentName: string;
};

export type AuthContext = {
  /** Distinguishes a human membership from a scoped API credential. */
  principalType?: AuthorizationPrincipal;
  authUserId: string;
  productKey: string;
  /**
   * Legacy identifier used by older tenant flows. In tenant contexts this is
   * tenant_memberships.id; do not persist it into auth_users foreign keys.
   */
  userId: string;
  tenantId: string;
  activeTenantId: string;
  role: UserRole;
  contextType: 'platform' | 'tenant';
  platformRole: string | null;
  platformPermissions: string[];
  permissions: string[];
  professionalId?: string;
  isPlatformAdmin: boolean;
  platformUserId?: string;
  pixKeyRegistered?: boolean;
  availableTenants?: AvailableTenant[];
  membershipId?: string;
  membershipStatus?: 'active' | 'inactive' | null;
  sessionId?: string;
  clientId?: string;
  /** Set for MCP bearer tokens: the connection that issued the call. */
  mcpConnectionId?: string;
  scope?: string;
  /**
   * The workspace of the API key. It differs from `tenantId` when the request names, in
   * `Corvo-Workspace`, a workspace that uses the key's plan.
   */
  apiKeyTenantId?: string;
  /** The API credential determines the execution environment. */
  apiKeyEnvironment?: ExecutionEnvironment;
  executionEnvironment?: ExecutionEnvironment;
};

export type PublicContext = {
  tenantId: string;
  source: 'public-booking' | 'whatsapp' | 'payment-webhook' | 'waitlist';
  verified: boolean;
};

export type RequestWithAuthContext = {
  authContext?: AuthContext;
  publicContext?: PublicContext;
  params?: Record<string, string | undefined>;
};
