import { Injectable, Logger } from '@nestjs/common';
import { CreditsService } from '@/modules/credits/application/credits.service';
import {
  AccountAuditRecorder,
  SYSTEM_ACTOR,
} from '@/modules/account-audit/domain/account-audit';
import {
  PaymentIntentStore,
  type PaymentIntent,
} from '../domain/payment-intent';
import { PaymentOpsAlert } from '../domain/payment-ops-alert';

export interface PaymentReversal {
  kind: 'refund' | 'dispute';
  /** Stripe's id of the charge or dispute. */
  reference: string;
  /** Our payment id (checkout `intent_id`), when the charge is one of our one-time payments. */
  intentId: string | null;
  /** Stripe invoice behind the charge, when it is a subscription one. */
  invoiceId?: string | null;
  /** Workspace known from the Stripe customer, used when the payment itself is not found. */
  tenantId: string | null;
  refundedCents: number;
  chargedCents: number;
}

/** How much of what was paid went back: everything on a dispute or a full refund. */
function returnedCents(
  reversal: PaymentReversal,
  intent: PaymentIntent,
): number {
  const paid = intent.paidCents ?? intent.amountCents;
  return reversal.kind === 'dispute' ||
    reversal.refundedCents >= reversal.chargedCents
    ? paid
    : Math.min(reversal.refundedCents, paid);
}

const brl = (cents: number) =>
  `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;

/**
 * What to do when Stripe takes a payment back (refund or dispute). Run it under the tenant lock,
 * once per Stripe event. Unused avulso notes are taken back, never below zero; a plan is left alone
 * and handed to a person, because only they can decide what the customer keeps.
 */
@Injectable()
export class PaymentReversalService {
  private readonly logger = new Logger(PaymentReversalService.name);

  constructor(
    private readonly intents: PaymentIntentStore,
    private readonly credits: CreditsService,
    private readonly audit: AccountAuditRecorder,
    private readonly ops: PaymentOpsAlert,
  ) {}

  /** The workspace that owns one of our Stripe payments. */
  async tenantOf(intentId: string): Promise<string | null> {
    return (await this.intents.findByRef('stripe', intentId))?.tenantId ?? null;
  }

  async handle(reversal: PaymentReversal): Promise<void> {
    const what = reversal.kind === 'dispute' ? 'Contestação' : 'Estorno';
    const intent = reversal.intentId
      ? await this.intents.findByRef('stripe', reversal.intentId)
      : null;
    if (!intent) {
      // Not an avulso/annual payment of ours: most likely a monthly subscription invoice.
      // The plan stays for a person to decide; only what was returned is noted on the payment.
      const invoice = reversal.invoiceId
        ? await this.intents.findByRef('stripe', reversal.invoiceId)
        : null;
      if (invoice)
        await this.intents.recordRefund(
          invoice.id,
          returnedCents(reversal, invoice),
        );
      this.logger.warn({
        event: 'stripe_reversal_without_payment',
        reference: reversal.reference,
        kind: reversal.kind,
      });
      await this.ops.notify({
        title: `${what} de cobrança sem pagamento avulso ou anual`,
        explanation:
          'O Stripe avisou um estorno ou uma contestação que não bate com nenhuma compra avulsa ou plano anual. Pode ser a mensalidade de uma assinatura: confira no Stripe e, se for o caso, ajuste o plano à mão.',
        rows: [
          ['Stripe', reversal.reference],
          ['Workspace', reversal.tenantId ?? 'não identificado'],
          ['Valor', brl(reversal.refundedCents || reversal.chargedCents)],
        ],
      });
      return;
    }
    if (!['paid', 'refunded', 'disputed'].includes(intent.status)) {
      // Never delivered (for example a mismatch held for review): nothing to take back.
      this.logger.warn({
        event: 'stripe_reversal_unpaid_intent',
        reference: reversal.reference,
        status: intent.status,
      });
      return;
    }
    const full =
      reversal.kind === 'dispute' ||
      reversal.refundedCents >= reversal.chargedCents;
    await this.intents.recordRefund(intent.id, returnedCents(reversal, intent));
    const taken =
      intent.kind === 'avulso'
        ? await this.credits.revokeAvulso(
            intent.tenantId,
            `stripe:${intent.providerRef}`,
            reversal.kind === 'dispute'
              ? { reason: 'chargeback' }
              : {
                  reason: 'refund',
                  refundedCents: reversal.refundedCents,
                  paidCents: reversal.chargedCents,
                },
          )
        : null;
    if (full)
      await this.intents.setStatus(
        intent.id,
        reversal.kind === 'dispute' ? 'disputed' : 'refunded',
        reversal.kind === 'dispute' ? ['paid', 'refunded'] : ['paid'],
      );
    await this.audit.record({
      tenantId: intent.tenantId,
      action: 'billing.payment_reversed',
      actor: SYSTEM_ACTOR,
      target: { type: 'payment', id: intent.id },
      metadata: {
        provider: 'stripe',
        reason: reversal.kind === 'dispute' ? 'chargeback' : 'refund',
        kind: intent.kind,
        amount_cents: reversal.refundedCents || reversal.chargedCents,
        units_revoked: taken?.revoked ?? 0,
        units_unrecovered: taken?.unrecovered ?? 0,
      },
    });
    await this.alert(intent, reversal, what, taken?.unrecovered ?? 0);
  }

  /** Disputes (the card issuer sets a deadline), plans and notes that were already spent need a person. */
  private async alert(
    intent: PaymentIntent,
    reversal: PaymentReversal,
    what: string,
    unrecovered: number,
  ): Promise<void> {
    if (
      intent.kind === 'avulso' &&
      reversal.kind === 'refund' &&
      unrecovered === 0
    )
      return;
    const todo =
      intent.kind === 'plan'
        ? 'O plano não foi cancelado sozinho: decida se o acesso continua e ajuste o plano do workspace à mão.'
        : unrecovered > 0
          ? `${unrecovered} nota(s) já tinham sido usadas e não puderam ser retiradas do saldo.`
          : 'As notas que sobraram foram retiradas do saldo.';
    await this.ops.notify({
      title: `${what} de pagamento no cartão`,
      explanation:
        reversal.kind === 'dispute'
          ? `O cliente contestou o pagamento no emissor do cartão. Responda a contestação no Stripe dentro do prazo. ${todo}`
          : `O Stripe devolveu o pagamento ao cliente. ${todo}`,
      rows: [
        ['Workspace', intent.tenantId],
        ['Pagamento', intent.id],
        ['Compra', intent.kind === 'plan' ? 'plano anual' : 'notas avulsas'],
        ['Pago', brl(intent.amountCents)],
        [
          'Devolvido ou contestado',
          brl(reversal.refundedCents || reversal.chargedCents),
        ],
        ['Stripe', reversal.reference],
      ],
    });
  }
}
