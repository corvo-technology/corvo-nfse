import {
  PaymentIntentStore,
  type PaymentIntent,
  type PaymentIntentStatus,
} from '../domain/payment-intent';

/** In-memory PaymentIntentStore for unit tests. */
export class MemoryPaymentIntentStore extends PaymentIntentStore {
  rows: PaymentIntent[] = [];
  /** Like a database transaction: when `work` throws, every change it made is undone. */
  async transaction<T>(work: () => Promise<T>): Promise<T> {
    const snapshot = this.rows.map((row) => ({ ...row }));
    try {
      return await work();
    } catch (error) {
      this.rows = snapshot;
      throw error;
    }
  }
  findByKey(tenantId: string, key: string) {
    return Promise.resolve(
      this.rows.find(
        (r) => r.tenantId === tenantId && r.idempotencyKey === key,
      ) ?? null,
    );
  }
  findById(tenantId: string, id: string) {
    return Promise.resolve(
      this.rows.find((r) => r.tenantId === tenantId && r.id === id) ?? null,
    );
  }
  findByRef(provider: string, ref: string) {
    return Promise.resolve(
      this.rows.find((r) => r.provider === provider && r.providerRef === ref) ??
        null,
    );
  }
  findLiveSubscriptions(tenantId: string) {
    return Promise.resolve(
      this.rows
        .filter(
          (r) =>
            r.tenantId === tenantId &&
            r.provider === 'woovi' &&
            r.kind === 'plan' &&
            r.cycle === 'monthly' &&
            r.idempotencyKey !== null &&
            ['pending', 'authorized'].includes(r.status),
        )
        .reverse(),
    );
  }
  findByProviderId(provider: PaymentIntent['provider'], providerId: string) {
    return Promise.resolve(
      this.rows.find(
        (r) => r.provider === provider && r.checkout?.providerId === providerId,
      ) ?? null,
    );
  }
  findPendingSince(provider: PaymentIntent['provider'], since: Date) {
    return Promise.resolve(
      this.rows.filter(
        (r) =>
          r.provider === provider &&
          r.status === 'pending' &&
          r.createdAt >= since,
      ),
    );
  }
  listPaid(tenantId: string, limit: number) {
    return Promise.resolve(
      this.rows
        .filter((r) => r.tenantId === tenantId && r.status === 'paid')
        .sort((a, b) => (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0))
        .slice(0, limit),
    );
  }
  insert(intent: PaymentIntent) {
    if (this.rows.some((r) => r.providerRef === intent.providerRef))
      return Promise.reject(Object.assign(new Error('dup'), { code: '23505' }));
    this.rows.push({ ...intent });
    return Promise.resolve();
  }
  markPaid(id: string, paidAt: Date, paidCents?: number) {
    const row = this.rows.find((r) => r.id === id)!;
    if (!['pending', 'authorized', 'expired'].includes(row.status))
      return Promise.resolve(false);
    row.status = 'paid';
    row.paidAt = paidAt;
    if (paidCents !== undefined) row.paidCents = paidCents;
    return Promise.resolve(true);
  }
  recordRefund(id: string, refundedCents: number) {
    const row = this.rows.find((r) => r.id === id)!;
    row.refundedCents = Math.max(row.refundedCents ?? 0, refundedCents);
    return Promise.resolve();
  }
  setStatus(
    id: string,
    status: PaymentIntentStatus,
    onlyFrom?: PaymentIntentStatus[],
  ) {
    const row = this.rows.find((r) => r.id === id)!;
    if (!onlyFrom || onlyFrom.includes(row.status)) row.status = status;
    return Promise.resolve();
  }
}
