import { idPath, query, request, toPage, unwrap, type Page, type PageParams } from "./api";

type Envelope<T> = { data: T };
type ListBody<T> = { data: T[]; pagination?: { limit?: number; hasMore?: boolean; nextCursor?: string | null } };

/** Types mirror api/src/modules/platform-admin/platform-admin.contract.ts (HTTP contract). */
export interface PlatformWindow { authorized: number; rejected: number; rejectionRate: number | null }
export interface PlatformWindows { today: PlatformWindow; d7: PlatformWindow; d30: PlatformWindow }
export interface PlatformRevenue { subscriptionCents: number; avulsoCents: number; totalCents: number }
export interface PlatformOverview {
  users: { total: number; new7d: number; new30d: number };
  invoices: { live: PlatformWindows; test: PlatformWindows };
  revenue: { d7: PlatformRevenue; d30: PlatformRevenue; stripeRecordedSince: string | null };
  adminGrants: { units7d: number; units30d: number };
}
export interface PlatformDocCounts { authorized: number; rejected: number }
/** The month's business numbers. `billing` is null when billing is off (self-hosted). */
export interface PlatformBusiness {
  monthStart: string;
  billing: {
    activeSubscribers: { total: number; byPlan: { planSlug: string; count: number }[]; byMethod: { card: number; pix: number } };
    mrrCents: number; newThisMonth: number; canceledThisMonth: number; revenueThisMonthCents: number; abandonedCheckouts: number;
  } | null;
  documents: { nfse: PlatformDocCounts; nfe: PlatformDocCounts; nfce: PlatformDocCounts };
}
export interface PlatformHealthFinding {
  id: string; code: string; targetKey: string; count: number; ids: string[];
  extra: Record<string, number | string>; firstSeenAt: string; lastSeenAt: string; resolvedAt: string | null;
}
export interface PlatformHealth { monitorEnabled: boolean; open: PlatformHealthFinding[]; resolvedLast24h: PlatformHealthFinding[] }
export interface PlatformUserRow {
  id: string; email: string; name: string;
  /** Workspace the row's plan and balance come from; null when the user has none. */
  tenantId: string | null;
  createdAt: string; planSlug: string | null;
  liveInvoicesThisMonth: number; avulsoBalance: number; companiesCount: number; lastActivityAt: string | null;
}
export interface PlatformWorkspace {
  tenantId: string; role: string; isOwn: boolean; plan: { slug: string; name: string } | null;
  usage: { included: number; authorized: number; reserved: number; periodEnd: string; unlimited?: boolean; productIncluded?: number; productUsed?: number } | null;
  avulsoBalance: number;
  companies: { id: string; taxId: string; legalName: string; municipalityCode: string; environment: string; certificateValidUntil: string | null }[];
  recentInvoices: { id: string; status: string; amount: number; environment: string; lastErrorCode: string | null; createdAt: string }[];
  credits: { id: string; type: string; source: string | null; amount: number; description: string | null; createdAt: string }[];
  payments: { id: string; kind: string; provider: string; amountCents: number; status: string; paidAt: string | null }[];
  apiKeys: { id: string; name: string; keyPrefix: string; environment: string; lastUsedAt: string | null }[];
  mcpConnections: { id: string; clientName: string; lastUsedAt: string | null }[];
}
export interface PlatformUserDetail {
  user: { id: string; email: string; name: string; emailVerifiedAt: string | null; createdAt: string; lastLoginAt: string | null };
  workspaces: PlatformWorkspace[];
}
export interface PlatformAttention {
  staleInvoices: { invoiceId: string; tenantId: string; userId: string; status: string; updatedAt: string }[];
  expiringCertificates: { companyId: string; tenantId: string; userId: string; taxId: string; validUntil: string }[];
  failingWebhooks: { tenantId: string; userId: string; failedCount24h: number; lastFailureAt: string }[];
  failedPayments: { tenantId: string; userId: string; source: "intent" | "subscription"; status: string; at: string }[];
}
export interface PlatformAuditEvent {
  id: string; actorEmail: string; action: "credit_grant" | "user_viewed" | "mcp.tool_call" | "mcp.consent_approved" | "mcp.connection_revoked" | "roadmap.create" | "roadmap.update" | "roadmap.delete" | "implementation_request.status" | "implementation_request.delete" | "nfe_access_changed" | "nfce_access_set" | "svc_forced_exit" | "referral.payout_paid" | "referral.payout_rejected" | "referral.pix_key_viewed" | "referral.commission_cancelled"; targetTenantId: string | null; targetUserId: string | null;
  reason: string | null; payload: Record<string, unknown>; success: boolean; createdAt: string;
}
/** A UF whose NF-e goes through the SVC right now. Mirrors `PlatformSvcState` of the API contract. */
export interface PlatformSvcState { uf: string; tpAmb: 1 | 2; authority: "SVCAN" | "SVCRS"; enteredAt: string | null; dhCont: string | null }
export interface CreditGrantResult { tenantId: string; amount: number; balance: number; replayed: boolean }
export interface CreditGrantBody { amount: number; reason: string; notifyUser: boolean }

/** An item of the roadmap as the owner sees it. `suggested` says it came from a customer (never who). Mirrors `PlatformRoadmapItem` of the API contract. */
export type PlatformRoadmapStatus = "pending" | "idea" | "planned" | "in_progress" | "launched" | "declined" | "archived";
export interface PlatformRoadmapItem {
  id: string; status: PlatformRoadmapStatus; titlePt: string; descriptionPt: string; titleEn: string | null; descriptionEn: string | null;
  likes: number; workspaces: number; payingWorkspaces: number; suggested: boolean; launchedAt: string | null; createdAt: string; updatedAt: string;
}
export interface PlatformRoadmapInput { status: PlatformRoadmapStatus; titlePt: string; descriptionPt: string; titleEn?: string | null; descriptionEn?: string | null }

/** A request of the on-premises setup page. What the person typed is untrusted text. Mirrors `StoredImplementationRequest` of the API. */
export const IMPLEMENTATION_STATUSES = ["new", "talking", "won", "discarded"] as const;
export type ImplementationStatus = (typeof IMPLEMENTATION_STATUSES)[number];
export interface PlatformImplementationRequest {
  id: string; createdAt: string; name: string; company: string; email: string; whatsapp: string | null;
  issues: ("nfse" | "nfe" | "nfce")[]; volume: "up_to_500" | "500_to_5000" | "over_5000" | null; server: "yes" | "no" | "unknown" | null;
  status: ImplementationStatus; statusChangedAt: string;
}
export interface PlatformImplementationPage {
  items: PlatformImplementationRequest[]; hasMore: boolean; nextCursor: string | null; counts: Record<ImplementationStatus, number>;
}

/** A connection of the administrative MCP. Mirrors `PlatformMcpConnectionRow` of the API contract. */
export interface PlatformMcpConnection {
  id: string; clientName: string; scopes: string[]; createdAt: string; expiresAt: string; lastUsedAt: string | null; status: "active" | "expired" | "revoked";
}
/** The authorization request of the administrative MCP, as it arrives in the consent page URL. */
export interface PlatformMcpConsentParams {
  client_id: string; redirect_uri: string; scope?: string; state: string; code_challenge: string; code_challenge_method: string;
}
export interface PlatformMcpConsent { client: { id: string; name: string }; redirect_host: string; scopes: { name: string; required: boolean }[] }

export const platformAdmin = {
  mcpConsent: async (params: PlatformMcpConsentParams, signal?: AbortSignal) => unwrap(await request<Envelope<PlatformMcpConsent>>(`/platform/mcp-consent${query(params)}`, { signal })),
  mcpConsentCode: async (params: PlatformMcpConsentParams, scopes: string[]) =>
    unwrap(await request<Envelope<{ challengeId: string; targetMasked: string }>>("/platform/mcp-consent/code", { method: "POST", body: JSON.stringify({ ...params, scopes }) })),
  mcpConsentDecide: async (params: PlatformMcpConsentParams, decision: "allow" | "deny", proof: { scopes?: string[]; challenge_id?: string; otp_code?: string }) =>
    unwrap(await request<Envelope<{ redirect_url: string }>>("/platform/mcp-consent", { method: "POST", body: JSON.stringify({ ...params, ...proof, decision }) })),
  mcpConnections: async (signal?: AbortSignal) => unwrap(await request<Envelope<PlatformMcpConnection[]>>("/platform/mcp-connections", { signal })),
  mcpRevoke: async (id: string): Promise<void> => { await request<null>(`/platform/mcp-connections/${idPath(id)}`, { method: "DELETE" }); },
  overview: async (signal?: AbortSignal) => unwrap(await request<Envelope<PlatformOverview>>("/platform/overview", { signal })),
  business: async (signal?: AbortSignal) => unwrap(await request<Envelope<PlatformBusiness>>("/platform/overview/business", { signal })),
  health: async (signal?: AbortSignal) => unwrap(await request<Envelope<PlatformHealth>>("/platform/health", { signal })),
  users: async (params: PageParams & { search?: string } = {}, signal?: AbortSignal): Promise<Page<PlatformUserRow>> =>
    toPage(await request<ListBody<PlatformUserRow>>(`/platform/users${query(params)}`, { signal })),
  user: async (id: string, signal?: AbortSignal) => unwrap(await request<Envelope<PlatformUserDetail>>(`/platform/users/${idPath(id)}`, { signal })),
  attention: async (signal?: AbortSignal) => unwrap(await request<Envelope<PlatformAttention>>("/platform/attention", { signal })),
  audit: async (params: PageParams = {}, signal?: AbortSignal): Promise<Page<PlatformAuditEvent>> =>
    toPage(await request<ListBody<PlatformAuditEvent>>(`/platform/audit${query(params)}`, { signal })),
  grantCredits: async (tenantId: string, body: CreditGrantBody, idempotencyKey: string) =>
    unwrap(await request<Envelope<CreditGrantResult>>(`/platform/tenants/${idPath(tenantId)}/credit-grants`, {
      method: "POST", body: JSON.stringify(body), headers: { "idempotency-key": idempotencyKey },
    })),
  roadmapList: async (signal?: AbortSignal) => unwrap(await request<Envelope<{ items: PlatformRoadmapItem[] }>>("/platform/roadmap", { signal })).items,
  roadmapCreate: async (input: PlatformRoadmapInput) => unwrap(await request<Envelope<PlatformRoadmapItem>>("/platform/roadmap", { method: "POST", body: JSON.stringify(input) })),
  roadmapUpdate: async (id: string, patch: Partial<PlatformRoadmapInput>) => unwrap(await request<Envelope<PlatformRoadmapItem>>(`/platform/roadmap/${idPath(id)}`, { method: "PATCH", body: JSON.stringify(patch) })),
  roadmapRemove: async (id: string): Promise<void> => { await request<null>(`/platform/roadmap/${idPath(id)}`, { method: "DELETE" }); },
  implementationRequests: async (params: PageParams & { status?: ImplementationStatus } = {}, signal?: AbortSignal) =>
    unwrap(await request<Envelope<PlatformImplementationPage>>(`/platform/implementation-requests${query(params)}`, { signal })),
  implementationSetStatus: async (id: string, status: ImplementationStatus) =>
    unwrap(await request<Envelope<PlatformImplementationRequest>>(`/platform/implementation-requests/${idPath(id)}`, { method: "PATCH", body: JSON.stringify({ status }) })),
  implementationRemove: async (id: string): Promise<void> => { await request<null>(`/platform/implementation-requests/${idPath(id)}`, { method: "DELETE" }); },
  /** The UFs whose NF-e is in the SVC (contingency) right now. */
  svcStates: async (signal?: AbortSignal) => unwrap(await request<Envelope<PlatformSvcState[]>>("/platform/contingency", { signal })),
  /** Takes one UF out of the SVC by hand. The reason is kept in the audit trail. */
  exitSvc: async (uf: string, tpAmb: 1 | 2, body: { reason: string }) =>
    unwrap(await request<Envelope<{ uf: string; tpAmb: 1 | 2; mode: "none" }>>(`/platform/contingency/${idPath(uf)}/${tpAmb}/exit`, { method: "POST", body: JSON.stringify(body) })),
};

/** Currency from integer cents, in the user's locale. */
export function formatBrl(cents: number, locale: string): string {
  return new Intl.NumberFormat(locale === "pt" ? "pt-BR" : locale, { style: "currency", currency: "BRL" }).format(cents / 100);
}
