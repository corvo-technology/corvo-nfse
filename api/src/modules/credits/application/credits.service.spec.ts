import { ICreditTransactionRepository } from '../domain/credit-transaction.repository';
import { CreditsService } from './credits.service';

describe('CreditsService', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';

  const buildCache = () => ({
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  });

  const buildTxRepo = (
    calculateBalanceReturn = 150,
  ): jest.Mocked<ICreditTransactionRepository> => ({
    listPage: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
    calculateBalance: jest.fn().mockResolvedValue(calculateBalanceReturn),
    calculateAvulsoBalance: jest.fn(),
    findPurchaseByPaymentRef: jest.fn(),
    sumAdjustmentsOf: jest.fn(),
    findByTenantId: jest.fn(),
    findByReservedInvoiceId: jest.fn(),
    findByReservedDocument: jest.fn(),
    confirm: jest.fn(),
    cancelReservation: jest.fn(),
  });

  it('reads balance from the ledger and caches it on first read', async () => {
    const cache = buildCache();
    const txRepo = buildTxRepo(150);
    const service = new CreditsService(cache as never, txRepo);

    const result = await service.getBalance(tenantId);

    expect(result).toEqual({ tenantId, balance: 150 });
    expect(txRepo.calculateBalance).toHaveBeenCalledWith(tenantId);
    expect(txRepo.save).not.toHaveBeenCalled();
    expect(cache.set).toHaveBeenCalledWith(
      `credit:balance:${tenantId}`,
      { tenantId, balance: 150 },
      expect.objectContaining({ ttlSeconds: expect.any(Number) }),
    );
  });

  it('returns cached balance without hitting the ledger', async () => {
    const cache = {
      get: jest.fn().mockResolvedValue({ tenantId, balance: 999 }),
      set: jest.fn(),
      delete: jest.fn(),
    };
    const txRepo = buildTxRepo();
    const service = new CreditsService(cache as never, txRepo);

    const result = await service.getBalance(tenantId);

    expect(result.balance).toBe(999);
    expect(txRepo.calculateBalance).not.toHaveBeenCalled();
  });

  it('grantAvulso credits whole notes at R$ 0,99 and records the payment ref', async () => {
    const cache = buildCache();
    const txRepo = buildTxRepo();
    const service = new CreditsService(cache as never, txRepo);

    const result = await service.grantAvulso(tenantId, 3, 'woovi:p1');

    expect(result.creditsGranted).toBe(3);
    expect(txRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId,
        amount: 3,
        type: 'purchase',
        source: 'avulso',
        amountBrlCents: 297,
        unitPriceCentsApplied: 99,
        stripeSessionId: 'woovi:p1',
      }),
      tenantId,
    );
    expect(cache.delete).toHaveBeenCalledWith(`credit:balance:${tenantId}`);
  });

  it.each([0, 1, 2, 3.5, -4, Number.NaN])(
    'grantAvulso refuses %s notes (minimum 3, whole numbers)',
    async (units) => {
      const txRepo = buildTxRepo();
      const service = new CreditsService(buildCache() as never, txRepo);
      await expect(service.grantAvulso(tenantId, units, 'p')).rejects.toThrow(
        /minimum/i,
      );
      expect(txRepo.save).not.toHaveBeenCalled();
    },
  );

  it('grantAvulso is idempotent per payment ref (duplicate insert is not an error)', async () => {
    const txRepo = buildTxRepo();
    txRepo.save.mockRejectedValueOnce(
      Object.assign(new Error('duplicate key'), { code: '23505' }),
    );
    const service = new CreditsService(buildCache() as never, txRepo);
    const result = await service.grantAvulso(tenantId, 5, 'woovi:p1');
    expect(result.creditsGranted).toBe(0);
  });

  it('grantAvulso rethrows non-duplicate failures', async () => {
    const txRepo = buildTxRepo();
    txRepo.save.mockRejectedValueOnce(new Error('db down'));
    const service = new CreditsService(buildCache() as never, txRepo);
    await expect(service.grantAvulso(tenantId, 5, 'p')).rejects.toThrow(
      'db down',
    );
  });

  it('previewPurchase prices notes at R$ 0,99 and enforces the minimum', () => {
    const service = new CreditsService(buildCache() as never, buildTxRepo());
    expect(service.previewPurchase(10)).toEqual({
      units: 10,
      unitPriceCents: 99,
      totalCents: 990,
    });
    expect(() => service.previewPurchase(2)).toThrow(/minimum/i);
  });

  it('grantBonus inserts a bonus transaction and invalidates the cache', async () => {
    const cache = buildCache();
    const txRepo = buildTxRepo();
    const service = new CreditsService(cache as never, txRepo);

    await service.grantBonus(tenantId, 50, 'Signup bonus');

    expect(txRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId,
        amount: 50,
        type: 'bonus',
        source: 'bonus',
        description: 'Signup bonus',
      }),
      tenantId,
    );
    expect(cache.delete).toHaveBeenCalledWith(`credit:balance:${tenantId}`);
  });

  it('grantBonus rejects zero-amount', async () => {
    const cache = buildCache();
    const txRepo = buildTxRepo();
    const service = new CreditsService(cache as never, txRepo);

    await expect(service.grantBonus(tenantId, 0, 'nothing')).rejects.toThrow(
      /non-zero/,
    );
    expect(txRepo.save).not.toHaveBeenCalled();
  });

  it('invalidateBalance apaga a chave do cache', async () => {
    const cache = buildCache();
    const service = new CreditsService(cache as never, buildTxRepo());

    await service.invalidateBalance(tenantId);

    expect(cache.delete).toHaveBeenCalledWith(`credit:balance:${tenantId}`);
  });

  describe('revokeAvulso (refund or chargeback of a payment)', () => {
    const grant = { id: 'tx-grant', amount: 10 };
    const build = (opts: {
      grant?: { id: string; amount: number } | null;
      taken?: number;
      avulso: number;
    }) => {
      const txRepo = {
        ...buildTxRepo(),
        findPurchaseByPaymentRef: jest
          .fn()
          .mockResolvedValue(opts.grant === undefined ? grant : opts.grant),
        sumAdjustmentsOf: jest.fn().mockResolvedValue(-(opts.taken ?? 0)),
        calculateAvulsoBalance: jest.fn().mockResolvedValue(opts.avulso),
      };
      const cache = buildCache();
      return {
        txRepo,
        cache,
        service: new CreditsService(cache as never, txRepo),
      };
    };
    const full = {
      reason: 'refund',
      refundedCents: 990,
      paidCents: 990,
    } as const;

    it('takes back every unused note of a fully refunded payment and records why', async () => {
      const { service, txRepo, cache } = build({ avulso: 10 });
      await expect(
        service.revokeAvulso(tenantId, 'stripe:r1', full),
      ).resolves.toEqual({ granted: 10, revoked: 10, unrecovered: 0 });
      expect(txRepo.findPurchaseByPaymentRef).toHaveBeenCalledWith(
        tenantId,
        'stripe:r1',
      );
      expect(txRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId,
          amount: -10,
          type: 'adjustment',
          source: 'avulso',
          relatedTransactionId: 'tx-grant',
          metadata: { reason: 'refund', paymentRef: 'stripe:r1' },
        }),
        tenantId,
      );
      expect(cache.delete).toHaveBeenCalledWith(`credit:balance:${tenantId}`);
    });

    it('never takes more than the unused balance, so it never goes negative', async () => {
      const { service, txRepo } = build({ avulso: 4 });
      await expect(
        service.revokeAvulso(tenantId, 'stripe:r1', full),
      ).resolves.toEqual({ granted: 10, revoked: 4, unrecovered: 6 });
      expect(txRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ amount: -4 }),
        tenantId,
      );
    });

    it('takes nothing when everything was spent (or the balance is already negative)', async () => {
      const { service, txRepo } = build({ avulso: -2 });
      await expect(
        service.revokeAvulso(tenantId, 'stripe:r1', full),
      ).resolves.toEqual({ granted: 10, revoked: 0, unrecovered: 10 });
      expect(txRepo.save).not.toHaveBeenCalled();
    });

    it('takes the same share of the notes for a partial refund, rounding in favor of the customer', async () => {
      const { service, txRepo } = build({ avulso: 10 });
      await service.revokeAvulso(tenantId, 'stripe:r1', {
        reason: 'refund',
        refundedCents: 330,
        paidCents: 990,
      });
      expect(txRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ amount: -3 }),
        tenantId,
      );
      const rounded = build({ avulso: 10 });
      await rounded.service.revokeAvulso(tenantId, 'stripe:r1', {
        reason: 'refund',
        refundedCents: 100,
        paidCents: 990,
      });
      expect(rounded.txRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ amount: -1 }),
        tenantId,
      );
    });

    it('counts what an earlier partial refund already took, so a repeated event takes nothing', async () => {
      const { service, txRepo } = build({ avulso: 7, taken: 3 });
      await expect(
        service.revokeAvulso(tenantId, 'stripe:r1', {
          reason: 'refund',
          refundedCents: 330,
          paidCents: 990,
        }),
      ).resolves.toEqual({ granted: 10, revoked: 0, unrecovered: 0 });
      expect(txRepo.save).not.toHaveBeenCalled();
    });

    it('takes only the rest when the refund grows to the full price', async () => {
      const { service, txRepo } = build({ avulso: 7, taken: 3 });
      await service.revokeAvulso(tenantId, 'stripe:r1', full);
      expect(txRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ amount: -7 }),
        tenantId,
      );
    });

    it('a chargeback takes back everything unused as a chargeback', async () => {
      const { service, txRepo } = build({ avulso: 10 });
      await service.revokeAvulso(tenantId, 'stripe:r1', {
        reason: 'chargeback',
      });
      expect(txRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: -10,
          metadata: { reason: 'chargeback', paymentRef: 'stripe:r1' },
        }),
        tenantId,
      );
    });

    it('does nothing for a payment that never granted notes', async () => {
      const { service, txRepo } = build({ grant: null, avulso: 10 });
      await expect(
        service.revokeAvulso(tenantId, 'stripe:none', full),
      ).resolves.toBeNull();
      expect(txRepo.save).not.toHaveBeenCalled();
    });
  });
});
