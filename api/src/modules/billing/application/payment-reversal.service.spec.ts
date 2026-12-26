import { PaymentReversalService } from './payment-reversal.service';
import { MemoryPaymentIntentStore } from './memory-payment-intent-store.testing';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import type { PaymentIntent } from '../domain/payment-intent';

const tenant = '11111111-1111-4111-8111-111111111111';

function setup() {
  const store = new MemoryPaymentIntentStore();
  const credits = {
    revokeAvulso: jest
      .fn()
      .mockResolvedValue({ granted: 10, revoked: 10, unrecovered: 0 }),
  };
  const ops = { notify: jest.fn().mockResolvedValue(undefined) };
  const audit = new FakeAccountAudit();
  const service = new PaymentReversalService(
    store,
    credits as never,
    audit,
    ops,
  );
  const add = (patch: Partial<PaymentIntent> = {}) => {
    const row: PaymentIntent = {
      id: 'pay-1',
      tenantId: tenant,
      kind: 'avulso',
      planSlug: null,
      cycle: null,
      units: 10,
      amountCents: 990,
      provider: 'stripe',
      providerRef: 'intent-1',
      idempotencyKey: 'k',
      status: 'paid',
      expiresAt: null,
      paidAt: new Date(),
      checkout: null,
      createdAt: new Date(),
      ...patch,
    };
    store.rows.push(row);
    return row;
  };
  return { service, store, credits, ops, audit, add };
}

const refund = (refundedCents: number, intentId: string | null = 'intent-1') =>
  ({
    kind: 'refund',
    reference: 'ch_1',
    intentId,
    tenantId: tenant,
    refundedCents,
    chargedCents: 990,
  }) as const;
const dispute = {
  kind: 'dispute',
  reference: 'dp_1',
  intentId: 'intent-1',
  tenantId: tenant,
  refundedCents: 0,
  chargedCents: 990,
} as const;

describe('PaymentReversalService', () => {
  it('finds the workspace of one of our payments', async () => {
    const f = setup();
    f.add();
    await expect(f.service.tenantOf('intent-1')).resolves.toBe(tenant);
    await expect(f.service.tenantOf('nope')).resolves.toBeNull();
  });

  it('takes back the unused notes of a fully refunded payment, marks it refunded and audits it', async () => {
    const f = setup();
    f.add();
    await f.service.handle(refund(990));
    expect(f.credits.revokeAvulso).toHaveBeenCalledWith(
      tenant,
      'stripe:intent-1',
      { reason: 'refund', refundedCents: 990, paidCents: 990 },
    );
    expect(f.store.rows[0].status).toBe('refunded');
    expect(f.audit.events).toEqual([
      expect.objectContaining({
        tenantId: tenant,
        action: 'billing.payment_reversed',
        target: { type: 'payment', id: 'pay-1' },
        metadata: expect.objectContaining({
          reason: 'refund',
          units_revoked: 10,
          units_unrecovered: 0,
        }),
      }),
    ]);
    // Everything was taken back: nothing for a person to do.
    expect(f.ops.notify).not.toHaveBeenCalled();
  });

  it('keeps a partly refunded payment as paid', async () => {
    const f = setup();
    f.add();
    await f.service.handle(refund(330));
    expect(f.store.rows[0].status).toBe('paid');
    expect(f.credits.revokeAvulso).toHaveBeenCalledWith(
      tenant,
      'stripe:intent-1',
      { reason: 'refund', refundedCents: 330, paidCents: 990 },
    );
  });

  it('alerts ops when some notes were already spent and could not be taken back', async () => {
    const f = setup();
    f.add();
    f.credits.revokeAvulso.mockResolvedValue({
      granted: 10,
      revoked: 4,
      unrecovered: 6,
    });
    await f.service.handle(refund(990));
    expect(f.ops.notify).toHaveBeenCalledTimes(1);
    expect(f.ops.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        explanation: expect.stringContaining('6 nota(s)') as string,
      }),
    );
  });

  it('takes back everything unused on a dispute, marks it disputed and always alerts ops', async () => {
    const f = setup();
    f.add();
    await f.service.handle(dispute);
    expect(f.credits.revokeAvulso).toHaveBeenCalledWith(
      tenant,
      'stripe:intent-1',
      { reason: 'chargeback' },
    );
    expect(f.store.rows[0].status).toBe('disputed');
    expect(f.audit.events[0].metadata).toMatchObject({ reason: 'chargeback' });
    expect(f.ops.notify).toHaveBeenCalledTimes(1);
  });

  it('a dispute after a refund still ends as disputed', async () => {
    const f = setup();
    f.add({ status: 'refunded' });
    await f.service.handle(dispute);
    expect(f.store.rows[0].status).toBe('disputed');
  });

  it('leaves an annual plan active and flags it for a person, with an audit entry', async () => {
    const f = setup();
    f.add({ kind: 'plan', planSlug: 'solo', cycle: 'annual', units: null });
    await f.service.handle(refund(990));
    expect(f.credits.revokeAvulso).not.toHaveBeenCalled();
    expect(f.store.rows[0].status).toBe('refunded');
    expect(f.audit.events[0].metadata).toMatchObject({ kind: 'plan' });
    expect(f.ops.notify).toHaveBeenCalledTimes(1);
    expect(f.ops.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        explanation: expect.stringContaining(
          'não foi cancelado sozinho',
        ) as string,
      }),
    );
  });

  it('alerts ops about a reversal that matches none of our payments, taking nothing', async () => {
    const f = setup();
    f.add();
    await f.service.handle(refund(990, null));
    await f.service.handle(refund(990, 'unknown'));
    expect(f.credits.revokeAvulso).not.toHaveBeenCalled();
    expect(f.store.rows[0].status).toBe('paid');
    expect(f.ops.notify).toHaveBeenCalledTimes(2);
    expect(f.audit.events).toHaveLength(0);
  });

  it('does nothing for a payment that was never delivered', async () => {
    const f = setup();
    f.add({ status: 'mismatch' });
    await f.service.handle(refund(990));
    expect(f.credits.revokeAvulso).not.toHaveBeenCalled();
    expect(f.store.rows[0].status).toBe('mismatch');
    expect(f.audit.events).toHaveLength(0);
  });
});
