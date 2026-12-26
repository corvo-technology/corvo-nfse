/* eslint-disable @typescript-eslint/no-unsafe-call */
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import { TenantOrmEntity } from '@/infra/persistence/typeorm/entities/tenant.orm-entity';
import { PlanOrmEntity } from '@/modules/plans/infra/plan.orm-entity';
import { TypeOrmPlanRepository } from '@/modules/plans/infra/typeorm-plan.repository';
import { PlanSeederService } from '@/modules/plans/application/plan-seeder.service';
import { PricingService } from '@/modules/plans/application/pricing.service';
import { CreditsService } from '@/modules/credits/application/credits.service';
import { TypeOrmCreditTransactionRepository } from '@/modules/credits/infra/typeorm-credit-transaction.repository';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import { TypeOrmBillingRepository } from './typeorm-billing.repository';
import { TypeOrmPaymentIntentStore } from './typeorm-payment-intent.store';
import { PaymentFulfillmentService } from '../application/payment-fulfillment.service';
import { PaymentReversalService } from '../application/payment-reversal.service';
import { StripePaymentsService } from '../application/stripe-payments.service';
import { WooviPaymentsService } from '../application/woovi-payments.service';
import type { PaymentIntent } from '../domain/payment-intent';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (url) {
  const parsed = new URL(url);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) ||
    !parsed.pathname.endsWith('_test')
  )
    throw new Error('Billing tests require a local _test database');
}
const describePostgres = url ? describe : describe.skip;
const schema = `payment_settle_${randomUUID().replaceAll('-', '')}`;

describePostgres(
  'payment delivery and reversal with real PostgreSQL transactions',
  () => {
    let db: DataSource;
    let repository: TypeOrmBillingRepository;
    let store: TypeOrmPaymentIntentStore;
    let credits: CreditsService;
    let ledger: TypeOrmCreditTransactionRepository;
    let woovi: WooviPaymentsService;
    let stripe: StripePaymentsService;
    let reversal: PaymentReversalService;
    let audit: FakeAccountAudit;
    let ops: { notify: jest.Mock };
    let wooviChargeValue = 990;

    beforeAll(async () => {
      db = new DataSource(
        createTypeOrmOptions({ url: url!, schema, ssl: false, logging: false }),
      );
      await db.initialize();
      await db.query(`CREATE SCHEMA "${schema}"`);
      await db.runMigrations();
      await new PlanSeederService(
        new TypeOrmPlanRepository(
          db.getRepository(PlanOrmEntity),
          db.getRepository(TenantOrmEntity),
        ),
      ).seedIfMissing();
      const context = new TypeOrmTransactionContext();
      const helper = new TypeOrmRepositoryHelper(db, context);
      repository = new TypeOrmBillingRepository(db, context);
      store = new TypeOrmPaymentIntentStore(helper);
      ledger = new TypeOrmCreditTransactionRepository(helper);
      // The balance cache only matters in production; here every read goes to the ledger.
      credits = new CreditsService(
        {
          get: jest.fn().mockResolvedValue(null),
          set: jest.fn(),
          delete: jest.fn(),
        } as never,
        ledger,
      );
      audit = new FakeAccountAudit();
      ops = { notify: jest.fn().mockResolvedValue(undefined) };
      const fulfillment = new PaymentFulfillmentService(
        credits,
        repository,
        { publishBestEffort: jest.fn() } as never,
        audit,
      );
      woovi = new WooviPaymentsService(
        {
          getCharge: jest.fn(async () => ({
            status: 'COMPLETED',
            value: wooviChargeValue,
          })),
        } as never,
        store,
        fulfillment,
        new PricingService(),
        repository,
      );
      stripe = new StripePaymentsService(
        {} as never,
        repository,
        store,
        fulfillment,
        new PricingService(),
        ops,
      );
      reversal = new PaymentReversalService(store, credits, audit, ops);
    }, 60000);
    afterAll(async () => {
      if (db?.isInitialized) {
        await db.query(`DROP SCHEMA "${schema}" CASCADE`);
        await db.destroy();
      }
    });
    afterEach(() => jest.restoreAllMocks());
    beforeEach(() => {
      wooviChargeValue = 990;
      ops.notify.mockClear();
    });

    async function tenant() {
      const id = randomUUID();
      const plan = await repository.plan('free');
      await db.manager.insert(TenantOrmEntity, { id, planId: plan!.id });
      return id;
    }
    async function intent(
      tenantId: string,
      provider: 'woovi' | 'stripe',
      patch: Partial<PaymentIntent> = {},
    ) {
      const row: PaymentIntent = {
        id: randomUUID(),
        tenantId,
        kind: 'avulso',
        planSlug: null,
        cycle: null,
        units: 10,
        amountCents: 990,
        provider,
        providerRef: randomUUID(),
        idempotencyKey: randomUUID(),
        status: 'pending',
        expiresAt: null,
        paidAt: null,
        checkout: null,
        createdAt: new Date(),
        ...patch,
      };
      await store.insert(row);
      return row;
    }
    const wooviEvent = (ref: string) => ({
      event: 'OPENPIX:CHARGE_COMPLETED',
      charge: { correlationID: ref, value: 990 },
      pix: { value: 990 },
    });
    const avulso = (tenantId: string) =>
      ledger.calculateAvulsoBalance(tenantId);
    const rows = (tenantId: string) =>
      db.query<Array<{ amount: number; type: string }>>(
        `SELECT amount, type FROM "${schema}".credit_transactions WHERE tenant_id = $1 ORDER BY created_at`,
        [tenantId],
      );
    const statusOf = async (id: string) =>
      (
        await db.query<Array<{ status: string; paid_at: Date | null }>>(
          `SELECT status, paid_at FROM "${schema}".payment_intents WHERE id = $1`,
          [id],
        )
      )[0];

    it('Woovi: a crash after the credits were written leaves the payment unpaid and without credits, and the redelivery delivers once', async () => {
      const tenantId = await tenant();
      const row = await intent(tenantId, 'woovi');
      // The grant really writes its row, then the process dies before the transaction ends.
      const real = credits.grantAvulso.bind(credits);
      jest
        .spyOn(credits, 'grantAvulso')
        .mockImplementationOnce(async (t, units, ref) => {
          await real(t, units, ref);
          throw new Error('killed');
        });
      await expect(
        woovi.handleEvent(wooviEvent(row.providerRef)),
      ).rejects.toThrow('killed');
      expect(await statusOf(row.id)).toMatchObject({
        status: 'pending',
        paid_at: null,
      });
      expect(await rows(tenantId)).toEqual([]);

      await woovi.handleEvent(wooviEvent(row.providerRef));
      await woovi.handleEvent(wooviEvent(row.providerRef));
      expect((await statusOf(row.id)).status).toBe('paid');
      expect(await rows(tenantId)).toEqual([{ amount: 10, type: 'purchase' }]);
    });

    it('Stripe: the mark and the credits commit together or not at all', async () => {
      const tenantId = await tenant();
      const row = await intent(tenantId, 'stripe');
      const real = credits.grantAvulso.bind(credits);
      jest
        .spyOn(credits, 'grantAvulso')
        .mockImplementationOnce(async (t, units, ref) => {
          await real(t, units, ref);
          throw new Error('killed');
        });
      const complete = () =>
        repository.locked(tenantId, () =>
          stripe.complete(row.providerRef, {
            amountCents: 990,
            currency: 'brl',
          }),
        );
      await expect(complete()).rejects.toThrow('killed');
      expect((await statusOf(row.id)).status).toBe('pending');
      expect(await rows(tenantId)).toEqual([]);
      await complete();
      expect((await statusOf(row.id)).status).toBe('paid');
      expect(await avulso(tenantId)).toBe(10);
    });

    it('Stripe: a session charged less than the price delivers nothing and waits for review', async () => {
      const tenantId = await tenant();
      const row = await intent(tenantId, 'stripe');
      await repository.locked(tenantId, () =>
        stripe.complete(row.providerRef, { amountCents: 100, currency: 'brl' }),
      );
      expect((await statusOf(row.id)).status).toBe('mismatch');
      expect(await rows(tenantId)).toEqual([]);
      expect(ops.notify).toHaveBeenCalledTimes(1);
    });

    describe('refund and dispute', () => {
      async function paid(tenantId: string) {
        const row = await intent(tenantId, 'stripe');
        await repository.locked(tenantId, () =>
          stripe.complete(row.providerRef, {
            amountCents: 990,
            currency: 'brl',
          }),
        );
        return row;
      }
      const reverse = (
        tenantId: string,
        row: PaymentIntent,
        patch: Partial<Parameters<PaymentReversalService['handle']>[0]> = {},
      ) =>
        repository.locked(tenantId, () =>
          reversal.handle({
            kind: 'refund',
            reference: 'ch_1',
            intentId: row.providerRef,
            tenantId,
            refundedCents: 990,
            chargedCents: 990,
            ...patch,
          }),
        );

      it('takes back only the unused notes and never makes the balance negative', async () => {
        const tenantId = await tenant();
        const row = await paid(tenantId);
        // Four notes were spent before the refund.
        await ledger.save(
          {
            tenantId,
            amount: -4,
            type: 'invoice_authorized',
            source: 'avulso',
            createdAt: new Date(),
          },
          tenantId,
        );
        await reverse(tenantId, row);
        expect(await avulso(tenantId)).toBe(0);
        expect(await rows(tenantId)).toEqual([
          { amount: 10, type: 'purchase' },
          { amount: -4, type: 'invoice_authorized' },
          { amount: -6, type: 'adjustment' },
        ]);
        expect((await statusOf(row.id)).status).toBe('refunded');
        expect(ops.notify).toHaveBeenCalledTimes(1);

        // The same refund again takes nothing more.
        await reverse(tenantId, row);
        expect(await avulso(tenantId)).toBe(0);
        expect(await rows(tenantId)).toHaveLength(3);
      });

      it('a partial refund takes its share, and the full refund later takes the rest', async () => {
        const tenantId = await tenant();
        const row = await paid(tenantId);
        await reverse(tenantId, row, { refundedCents: 330 });
        expect(await avulso(tenantId)).toBe(7);
        expect((await statusOf(row.id)).status).toBe('paid');
        await reverse(tenantId, row, { refundedCents: 990 });
        expect(await avulso(tenantId)).toBe(0);
        expect((await statusOf(row.id)).status).toBe('refunded');
      });

      it('a dispute takes back the unused notes and marks the payment disputed', async () => {
        const tenantId = await tenant();
        const row = await paid(tenantId);
        await reverse(tenantId, row, { kind: 'dispute', refundedCents: 0 });
        expect(await avulso(tenantId)).toBe(0);
        expect((await statusOf(row.id)).status).toBe('disputed');
        expect(audit.events.at(-1)).toMatchObject({
          action: 'billing.payment_reversed',
          tenantId,
        });
      });
    });
  },
);
