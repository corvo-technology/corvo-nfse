import { idPath, query, request, toPage, unwrap, type Page } from "./api";
import type { ReferralRules } from "./referral-rules";

type Envelope<T> = { data: T };
/** Types mirror api/src/modules/referrals (HTTP contract). */
export interface ReferralSummary {
  rules: ReferralRules;
  participant: boolean;
  termsAccepted: boolean;
  /** Only present once the version in force was accepted. */
  code: string | null;
  pixKeyMask: string | null;
  balance: { availableCents: number; pendingCents: number; paidCents: number; paidCount: number; hasOpenPayout: boolean };
  signups: number;
  paying: number;
}
export type CommissionKind = "first_monthly" | "renewal" | "annual" | "avulso";
export type CommissionStatus = "pending" | "available" | "in_payout" | "received" | "cancelled";
export interface ReferralCommission {
  id: string; name: string | null; kind: CommissionKind; paidAt: string; availableAt: string; amountCents: number; status: CommissionStatus;
}
export type PayoutStatus = "requested" | "paid" | "rejected";
export interface ReferralPayout {
  id: string; amountCents: number; pixKeyMask: string; status: PayoutStatus; rejectReason: string | null; requestedAt: string; decidedAt: string | null;
}
export interface AdminPayout extends ReferralPayout {
  userId: string; name: string | null; email: string | null; payingReferrals: number;
}
export interface AdminPayoutOverview {
  waitingCount: number; waitingCents: number; paidThisMonthCents: number; paidThisMonthCount: number; pendingReleaseCents: number; holdDays: number;
  toPay: (AdminPayout & { refundedAfterRequest: boolean; own: boolean; sharedDocument: boolean })[];
  history: AdminPayout[];
}
export interface AdminCommission {
  id: string; referrerEmail: string | null; referredEmail: string | null; kind: CommissionKind; method: "pix" | "card"; paidAt: string; amountCents: number; reversedCents: number; cancelReason: string | null;
}
export interface PayoutInput { pixKey?: string; challengeId?: string; code?: string; termsVersion?: string }

const get = async <T>(path: string, signal?: AbortSignal) => unwrap(await request<Envelope<T>>(path, { signal }));

export const referrals = {
  summary: (signal?: AbortSignal) => get<ReferralSummary>("/referrals/me", signal),
  commissions: async (signal?: AbortSignal) => (await get<{ items: ReferralCommission[] }>("/referrals/commissions", signal)).items,
  payouts: async (signal?: AbortSignal) => (await get<{ items: ReferralPayout[] }>("/referrals/payouts", signal)).items,
  /** Records the acceptance of the terms (once per version) and returns the code. */
  acceptAndGetCode: async (termsVersion: string) => unwrap(await request<Envelope<{ code: string }>>("/referrals/link", { method: "POST", body: JSON.stringify({ termsVersion }) })),
  sendPixKeyCode: async (pixKey: string) => unwrap(await request<Envelope<{ challengeId: string }>>("/referrals/pix-key-code", { method: "POST", body: JSON.stringify({ pixKey }) })),
  requestPayout: async (input: PayoutInput, idempotencyKey: string) =>
    unwrap(await request<Envelope<ReferralPayout>>("/referrals/payouts", { method: "POST", body: JSON.stringify(input), headers: { "idempotency-key": idempotencyKey } })),
};

export const referralsAdmin = {
  payouts: (signal?: AbortSignal) => get<AdminPayoutOverview>("/referrals-admin/payouts", signal),
  commissions: async (cursor?: string, signal?: AbortSignal): Promise<Page<AdminCommission>> =>
    toPage(await request<{ data: AdminCommission[]; pagination?: { hasMore?: boolean; nextCursor?: string | null } }>(`/referrals-admin/commissions${query({ cursor })}`, { signal })),
  revealPixKey: async (id: string) => unwrap(await request<Envelope<{ pixKey: string }>>(`/referrals-admin/payouts/${idPath(id)}/pix-key`, { method: "POST" })),
  markPaid: async (id: string) => unwrap(await request<Envelope<{ id: string }>>(`/referrals-admin/payouts/${idPath(id)}/paid`, { method: "POST" })),
  reject: async (id: string, reason: string) => unwrap(await request<Envelope<{ id: string }>>(`/referrals-admin/payouts/${idPath(id)}/reject`, { method: "POST", body: JSON.stringify({ reason }) })),
  cancelCommission: async (id: string, reason: string) => unwrap(await request<Envelope<{ id: string }>>(`/referrals-admin/commissions/${idPath(id)}/cancel`, { method: "POST", body: JSON.stringify({ reason }) })),
};

export const referralLink = (code: string) => `${window.location.origin}/r/${code}`;
export const formatBrl = (cents: number, locale: string) =>
  new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { style: "currency", currency: "BRL" }).format(cents / 100);
export const formatDay = (iso: string, locale: string, short = false) =>
  new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-GB", { day: "2-digit", month: "2-digit", ...(short ? {} : { year: "numeric" }), timeZone: "America/Sao_Paulo" }).format(new Date(iso));
