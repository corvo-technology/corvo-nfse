export const ACCOUNT_NOTICE = 'account.notice';

/** Something the workspace's admins should hear about by e-mail. Live only: callers never publish test activity. */
export type AccountNotice =
  | { kind: 'credits-added'; units: number }
  // A paid plan started or changed. Sent once per change, never on a renewal of the same plan.
  | {
      kind: 'plan-activated';
      planSlug: string;
      planName: string;
      monthlyAllowance: number;
      /** NF-e and NFC-e per month; null when the plan has no limit of notes. */
      productNoteAllowance: number | null;
      /** Null when the plan has no limit of companies. */
      maxActiveCompanies: number | null;
      /** Price of one note above the allowance, in cents; 0 when the plan has none. */
      extraNoteCents: number;
      cycle: 'monthly' | 'annual';
      /** Null when the provider did not tell what was charged. */
      amountCents: number | null;
      renewsAt: Date;
      method: 'pix' | 'pix-automatico' | 'card';
    }
  | {
      kind: 'invoice-rejected';
      invoiceId: string;
      reason: string;
      /** Our own code or the Receita's (E0120 and the like), when the invoice has one. */
      errorCode?: string | null;
    }
  | { kind: 'api-key-created'; name: string }
  | { kind: 'mcp-connected'; clientName: string }
  | { kind: 'credits-exhausted'; notes: 'service' | 'product' }
  // To the payer: a workspace that uses its plan reached its monthly limit. Once per period.
  | {
      kind: 'workspace-limit-reached';
      sharedTenantId: string;
      /** Null when nobody named the workspace. */
      workspaceName: string | null;
      periodStart: Date;
      periodEnd: Date;
    }
  // To the payer: someone in a shared workspace asked for more notes.
  | {
      kind: 'workspace-limit-requested';
      sharedTenantId: string;
      workspaceName: string | null;
    }
  // A webhook delivery gave up after every retry. Never carries the url, secret or body.
  | {
      kind: 'webhook-delivery-failed';
      webhookConfigId: string;
      eventType: string;
    }
  // A sale from a payment platform could not become an invoice and waits for the client.
  | {
      kind: 'integration-sale-needs-attention';
      operationId: string;
      connectionId: string;
      provider: string;
      amountCents: number;
      paidAt: Date;
      buyerName: string | null;
      /** A BlockReason code. */
      reason: string;
      /** Sales of the workspace waiting right now, this one included. */
      pendingCount: number;
    }
  | { kind: 'payment-failed' }
  | { kind: 'pix-expired' }
  | { kind: 'payment-mismatch' }
  | { kind: 'subscription-canceled' }
  | {
      kind: 'member-invited';
      email: string;
      /** The invitee's name, as the admin typed it. */
      name: string;
      role: string;
      /** Single-use secret for the accept link. Lives only in this in-process event. */
      token: string;
      inviterName?: string;
      /** Null when nobody named the workspace. */
      workspaceName: string | null;
    }
  | { kind: 'member-joined'; name: string; email: string; role: string }
  | {
      kind: 'accountant-package-failed';
      companyId: string;
      companyName: string;
      /** YYYY-MM */
      month: string;
    }
  | {
      kind: 'accountant-package-empty';
      companyId: string;
      companyName: string;
      /** YYYY-MM */
      month: string;
    }
  | {
      kind: 'accountant-package-too-large';
      companyId: string;
      companyName: string;
      /** YYYY-MM */
      month: string;
      count: number;
      limit: number;
    }
  | {
      kind: 'certificate-expiring';
      certificateId: string;
      /** 'proxy' is a certificate of an accountant's office shared by many companies. */
      purpose: 'company' | 'proxy';
      holderName: string | null;
      /** Live companies pointing to the certificate. */
      companies: Array<{ id: string; name: string }>;
      /** 30 or 7 days left, or 0 once it has expired. */
      stage: 30 | 7 | 0;
      validUntil: Date;
    }
  // Older publishers know only the company: the listener finds the certificate it points to.
  | {
      kind: 'certificate-expiring';
      companyId: string;
      companyName: string;
      stage: 30 | 7 | 0;
      validUntil: Date;
    }
  // What the national portal registered about an invoice after it was authorized.
  | {
      kind: 'invoice-cancelled-on-portal';
      invoiceId: string;
      nfseNumber: number | null;
      reason: string | null;
    }
  | {
      kind: 'invoice-rejected-by-taker';
      invoiceId: string;
      nfseNumber: number | null;
      reason: string | null;
    }
  // An NFC-e issued off-line is 20 hours old and was not transmitted yet (the limit is 24 hours).
  | {
      kind: 'nfce-contingency-deadline';
      documentId: string;
      number: number | null;
      deadlineAt: Date;
    }
  | {
      kind: 'invoice-blocked-on-portal';
      invoiceId: string;
      nfseNumber: number | null;
    };

export type AccountNoticeEvent = {
  name: typeof ACCOUNT_NOTICE;
  tenantId: string;
  notice: AccountNotice;
};

export function accountNotice(
  tenantId: string,
  notice: AccountNotice,
): AccountNoticeEvent {
  return { name: ACCOUNT_NOTICE, tenantId, notice };
}
