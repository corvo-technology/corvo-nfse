/** HTTP contract of the platform admin (mirrored in web/lib/platform-admin.ts). */

export type Win = {
  authorized: number;
  rejected: number;
  rejectionRate: number | null;
};
export type Windows = { today: Win; d7: Win; d30: Win };
export type Rev = {
  subscriptionCents: number;
  avulsoCents: number;
  totalCents: number;
};

export type PlatformOverview = {
  users: { total: number; new7d: number; new30d: number };
  invoices: { live: Windows; test: Windows };
  revenue: { d7: Rev; d30: Rev; stripeRecordedSince: string | null };
  adminGrants: { units7d: number; units30d: number };
};

export type DocCounts = { authorized: number; rejected: number };

/** Business numbers of the current month (America/Sao_Paulo). `billing` is null when billing is off. */
export type PlatformBusiness = {
  monthStart: string;
  billing: {
    activeSubscribers: {
      total: number;
      byPlan: { planSlug: string; count: number }[];
      byMethod: { card: number; pix: number };
    };
    mrrCents: number;
    newThisMonth: number;
    canceledThisMonth: number;
    revenueThisMonthCents: number;
    abandonedCheckouts: number;
  } | null;
  documents: { nfse: DocCounts; nfe: DocCounts; nfce: DocCounts };
};

export type PlatformHealthFinding = {
  id: string;
  code: string;
  targetKey: string;
  count: number;
  ids: string[];
  extra: Record<string, number | string>;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
};

export type PlatformHealth = {
  monitorEnabled: boolean;
  open: PlatformHealthFinding[];
  resolvedLast24h: PlatformHealthFinding[];
};

export type PlatformUserRow = {
  id: string;
  email: string;
  name: string;
  /** Workspace the row's balance and plan come from; null when the user has none. */
  tenantId: string | null;
  createdAt: string;
  planSlug: string | null;
  liveInvoicesThisMonth: number;
  avulsoBalance: number;
  companiesCount: number;
  lastActivityAt: string | null;
};

export type PlatformUserDetail = {
  user: {
    id: string;
    email: string;
    name: string;
    emailVerifiedAt: string | null;
    createdAt: string;
    lastLoginAt: string | null;
  };
  workspaces: {
    tenantId: string;
    role: string;
    isOwn: boolean;
    plan: { slug: string; name: string } | null;
    usage: {
      included: number;
      authorized: number;
      reserved: number;
      periodEnd: string;
      /** No limit of notes; `included` is then only the stored allowance. */
      unlimited: boolean;
      /** NF-e and NFC-e. `authorized` and `reserved` above are service notes. */
      productIncluded: number;
      productUsed: number;
    } | null;
    avulsoBalance: number;
    companies: {
      id: string;
      taxId: string;
      legalName: string;
      municipalityCode: string;
      environment: string;
      certificateValidUntil: string | null;
    }[];
    recentInvoices: {
      id: string;
      status: string;
      amount: number;
      environment: string;
      lastErrorCode: string | null;
      createdAt: string;
    }[];
    credits: {
      id: string;
      type: string;
      source: string | null;
      amount: number;
      description: string | null;
      createdAt: string;
    }[];
    payments: {
      id: string;
      kind: string;
      provider: string;
      amountCents: number;
      status: string;
      paidAt: string | null;
    }[];
    apiKeys: {
      id: string;
      name: string;
      keyPrefix: string;
      environment: string;
      lastUsedAt: string | null;
    }[];
    mcpConnections: {
      id: string;
      clientName: string;
      lastUsedAt: string | null;
    }[];
  }[];
};

export type PlatformAttention = {
  staleInvoices: {
    invoiceId: string;
    tenantId: string;
    userId: string;
    status: string;
    updatedAt: string;
  }[];
  expiringCertificates: {
    companyId: string;
    tenantId: string;
    userId: string;
    taxId: string;
    validUntil: string;
  }[];
  failingWebhooks: {
    tenantId: string;
    userId: string;
    failedCount24h: number;
    lastFailureAt: string;
  }[];
  failedPayments: {
    tenantId: string;
    userId: string;
    source: 'intent' | 'subscription';
    status: string;
    at: string;
  }[];
};

/** One UF whose NF-e goes through the SVC right now. */
export type PlatformSvcState = {
  uf: string;
  tpAmb: 1 | 2;
  authority: 'SVCAN' | 'SVCRS';
  enteredAt: string | null;
  dhCont: string | null;
};

export type PlatformAuditEvent = {
  id: string;
  actorEmail: string;
  action:
    | 'credit_grant'
    | 'user_viewed'
    // Admin MCP: origin, connection and tool name; never texts or personal data.
    | 'mcp.tool_call'
    | 'mcp.consent_approved'
    | 'mcp.connection_revoked'
    | 'roadmap.create'
    | 'roadmap.update'
    | 'roadmap.delete'
    | 'implementation_request.status'
    | 'implementation_request.delete'
    // Old events: the release no longer exists, but the audit log keeps what was done.
    | 'nfe_access_changed'
    | 'nfce_access_set'
    | 'svc_forced_exit';
  targetTenantId: string | null;
  targetUserId: string | null;
  reason: string | null;
  payload: Record<string, unknown>;
  success: boolean;
  createdAt: string;
};

export type CreditGrantResult = {
  tenantId: string;
  amount: number;
  balance: number;
  replayed: boolean;
};

export type RoadmapStatus =
  | 'pending'
  | 'idea'
  | 'planned'
  | 'in_progress'
  | 'launched'
  | 'declined'
  | 'archived';

/** An item of the roadmap as the owner sees it. `suggested` tells it came from a customer (who, never). */
export type PlatformRoadmapItem = {
  id: string;
  status: RoadmapStatus;
  titlePt: string;
  descriptionPt: string;
  titleEn: string | null;
  descriptionEn: string | null;
  likes: number;
  /** Distinct workspaces among the likes. */
  workspaces: number;
  /** Of those, the ones with a paid plan whose `paid_until` is still in the future (computed on the query). */
  payingWorkspaces: number;
  suggested: boolean;
  launchedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A connection of the administrative MCP. */
export type PlatformMcpConnectionRow = {
  id: string;
  clientName: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  status: 'active' | 'expired' | 'revoked';
};
