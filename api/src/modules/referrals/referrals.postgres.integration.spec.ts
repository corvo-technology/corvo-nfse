import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import {
  createRestrictedRuntimeDatabase,
  localTestDatabaseUrl,
  type RestrictedRuntimeDatabase,
} from '@/infra/database/testing/restricted-runtime-database';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import {
  runAsSystem,
  runWithAuthUser,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { TenantOrmEntity } from '@/infra/persistence/typeorm/entities/tenant.orm-entity';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import { TypeOrmUnitOfWork } from '@/infra/persistence/typeorm/typeorm-unit-of-work';
import { PlanOrmEntity } from '@/modules/plans/infra/plan.orm-entity';
import { TypeOrmPlanRepository } from '@/modules/plans/infra/typeorm-plan.repository';
import { PlanSeederService } from '@/modules/plans/application/plan-seeder.service';
import { PricingService } from '@/modules/plans/application/pricing.service';
import { CreditsService } from '@/modules/credits/application/credits.service';
import { TypeOrmCreditTransactionRepository } from '@/modules/credits/infra/typeorm-credit-transaction.repository';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import { TypeOrmBillingRepository } from '@/modules/billing/infra/typeorm-billing.repository';
import { TypeOrmPaymentIntentStore } from '@/modules/billing/infra/typeorm-payment-intent.store';
import { PaymentFulfillmentService } from '@/modules/billing/application/payment-fulfillment.service';
import { PaymentReversalService } from '@/modules/billing/application/payment-reversal.service';
import { StripePaymentsService } from '@/modules/billing/application/stripe-payments.service';
import { WooviPaymentsService } from '@/modules/billing/application/woovi-payments.service';
import type { PaymentIntent } from '@/modules/billing/domain/payment-intent';
import { PlatformAdminAuditRepository } from '@/modules/platform-admin/infra/platform-admin-audit.repository';
import { ReferralAccountService } from './application/referral-account.service';
import { ReferralAdminService } from './application/referral-admin.service';
import { ReferralAttributionService } from './application/referral-attribution.service';
import { ReferralCommissionService } from './application/referral-commission.service';
import { ReferralRulesService } from './application/referral-rules.service';
import { REFERRAL_TERMS_VERSION } from './domain/terms';
import { TypeOrmReferralRepository } from './infra/typeorm-referral.repository';
import { PlatformReferralAdminAudit } from './infra/platform-referral-admin-audit';

const url = localTestDatabaseUrl();
const describePostgres = url ? describe : describe.skip;
const DAY = 86_400_000;

const DEFAULT_RULES = {
  enabled: true,
  firstPaymentPercent: 30,
  recurringPercent: 10,
  commissionMonths: 12,
  holdDays: 30,
  minPayoutCents: 2_000,
  attributionDays: 30,
};

describePostgres('referral program on real PostgreSQL', () => {
  let database: RestrictedRuntimeDatabase;
  let rules = { ...DEFAULT_RULES };
  let t: (table: string) => string;

  const config = {
    get: (key: string) => (key === 'referrals' ? rules : undefined),
    getOrThrow: (key: string) =>
      key === 'referrals'
        ? rules
        : {
            secretsEncryptionKey: Buffer.alloc(32, 7).toString('base64'),
          },
  };
  const otp = {
    request: jest.fn().mockResolvedValue({
      challengeId: randomUUID(),
      expiresAt: Date.now() + 60_000,
      resendAvailableAt: Date.now(),
    }),
  };
  const challenges = {
    verify: jest.fn((input: { code: string }) =>
      Promise.resolve({ valid: input.code === '123456' }),
    ),
  };

  /** The services on one connection pool, as the application wires them. */
  function harness(source: DataSource) {
    const context = new TypeOrmTransactionContext();
    const helper = new TypeOrmRepositoryHelper(source, context);
    const db = new TypeOrmReferralRepository(
      source,
      helper,
      new TypeOrmUnitOfWork(source, context),
    );
    const ruleService = new ReferralRulesService(config as never);
    const billing = new TypeOrmBillingRepository(source, context);
    const store = new TypeOrmPaymentIntentStore(helper, config as never);
    const credits = new CreditsService(
      {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn(),
        delete: jest.fn(),
      } as never,
      new TypeOrmCreditTransactionRepository(helper),
    );
    const audit = new FakeAccountAudit();
    const ops = { notify: jest.fn().mockResolvedValue(undefined) };
    const fulfillment = new PaymentFulfillmentService(
      credits,
      billing,
      { publishBestEffort: jest.fn() } as never,
      audit,
    );
    const woovi = new WooviPaymentsService(
      {
        getCharge: jest.fn(async (ref: string) => {
          const [row] = await database.admin.query<Array<{ v: number }>>(
            `SELECT amount_cents AS v FROM ${t('payment_intents')} WHERE provider_ref = $1`,
            [ref],
          );
          return { status: 'COMPLETED', value: row?.v ?? contractValue };
        }),
        getSubscription: jest.fn(async () => ({
          pixRecurringStatus: 'APPROVED',
        })),
      } as never,
      store,
      fulfillment,
      new PricingService(),
      billing,
    );
    const stripe = new StripePaymentsService(
      {} as never,
      billing,
      store,
      fulfillment,
      new PricingService(),
      ops,
    );
    const cipher = new SecretsCipherService(config as never);
    return {
      db,
      store,
      billing,
      woovi,
      stripe,
      reversal: new PaymentReversalService(store, credits, audit, ops),
      attribution: new ReferralAttributionService(db, ruleService),
      commissions: new ReferralCommissionService(db, ruleService),
      account: new ReferralAccountService(
        db,
        ruleService,
        cipher,
        otp as never,
        challenges as never,
      ),
      admin: new ReferralAdminService(
        db,
        cipher,
        new PlatformReferralAdminAudit(
          new PlatformAdminAuditRepository(helper),
        ),
        ruleService,
      ),
    };
  }

  let contractValue = 0;
  /** The role the application runs with: row-level security applies. */
  let app: ReturnType<typeof harness>;
  /** Owner connections (a real pool), for the concurrency cases. */
  let pooled: ReturnType<typeof harness>;

  beforeAll(async () => {
    database = await createRestrictedRuntimeDatabase(url!, 'referrals');
    t = database.table;
    await new PlanSeederService(
      new TypeOrmPlanRepository(
        database.admin.getRepository(PlanOrmEntity),
        database.admin.getRepository(TenantOrmEntity),
      ),
    ).seedIfMissing();
    app = harness(database.runtime);
    pooled = harness(database.admin);
  }, 120_000);

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    rules = { ...DEFAULT_RULES };
    jest.restoreAllMocks();
    // Each test reads global totals (admin overview), so each starts clean.
    await database.admin.query(
      `TRUNCATE ${t('referral_commissions')}, ${t('referral_payouts')}, ${t('referrals')}, ${t('referral_participants')} CASCADE`,
    );
    await database.admin.query(
      `UPDATE ${t('payment_intents')} SET referral_sync = false`,
    );
  });

  async function person(email = `${randomUUID()}@example.com`, name = '') {
    const id = randomUUID();
    await database.admin.query(
      `INSERT INTO ${t('auth_users')} (id, email, name, email_verified_at) VALUES ($1, $2, $3, now())`,
      [id, email, name],
    );
    return { id, email };
  }
  /** With no owner, the workspace belongs to the person whose user id it has. */
  async function workspace(id: string, ownerUserId: string | null = null) {
    const plan = await pooled.billing.plan('free');
    await database.admin.manager.insert(TenantOrmEntity, {
      id,
      planId: plan!.id,
      ownerUserId,
    });
    return id;
  }
  /** Another workspace of a person: an id of its own and them as the owner. */
  const extraWorkspace = (ownerUserId: string) =>
    workspace(randomUUID(), ownerUserId);
  const member = (userId: string, tenantId: string) =>
    database.admin.query(
      `INSERT INTO ${t('tenant_memberships')} (auth_user_id, tenant_id, role) VALUES ($1, $2, 'admin')`,
      [userId, tenantId],
    );
  /** A referrer who accepted the terms, and someone who signed up through their link. */
  async function pair() {
    const referrer = await person(undefined, 'Rita Referrer');
    const { code } = await app.account.acceptAndGetCode(
      referrer.id,
      REFERRAL_TERMS_VERSION,
    );
    const referred = await person(undefined, 'Maria de Souza');
    await workspace(referred.id);
    await app.attribution.attribute(referred, code);
    return { referrer, referred, code };
  }
  async function intent(
    tenantId: string,
    patch: Partial<PaymentIntent> = {},
  ): Promise<PaymentIntent> {
    const row: PaymentIntent = {
      id: randomUUID(),
      tenantId,
      kind: 'plan',
      planSlug: 'solo',
      cycle: 'monthly',
      units: null,
      amountCents: 10_000,
      provider: 'woovi',
      providerRef: randomUUID(),
      idempotencyKey: randomUUID(),
      status: 'pending',
      expiresAt: null,
      paidAt: null,
      checkout: null,
      createdAt: new Date(),
      ...patch,
    };
    await pooled.store.insert(row);
    return row;
  }
  /** Confirms a payment the way a settled charge does, at a chosen date. */
  async function pay(
    tenantId: string,
    patch: Partial<PaymentIntent> = {},
    at = new Date(),
  ) {
    const row = await intent(tenantId, patch);
    await pooled.store.markPaid(row.id, at);
    await app.commissions.processPending();
    return row;
  }
  const commissionsOf = (userId: string) =>
    database.admin.query<
      Array<{
        kind: string;
        base_cents: number;
        amount_cents: number;
        reversed_cents: number;
        payment_intent_id: string;
      }>
    >(
      `SELECT * FROM ${t('referral_commissions')} WHERE referrer_user_id = $1 ORDER BY paid_at, created_at`,
      [userId],
    );
  const amounts = async (userId: string) =>
    (await commissionsOf(userId)).map((c) => c.amount_cents - c.reversed_cents);
  const balance = async (userId: string, now = new Date()) =>
    (await app.account.summary(userId, now)).balance;
  const released = () => new Date(Date.now() + 31 * DAY);
  const actor = async () => {
    const admin = await person();
    return { authUserId: admin.id, email: admin.email, ipHash: null };
  };

  describe('terms and link', () => {
    it('shows no link before the acceptance, records it once per version and keeps the code', async () => {
      const user = await person();
      expect((await app.account.summary(user.id)).code).toBeNull();

      const first = await app.account.acceptAndGetCode(
        user.id,
        REFERRAL_TERMS_VERSION,
      );
      const again = await app.account.acceptAndGetCode(
        user.id,
        REFERRAL_TERMS_VERSION,
      );
      expect(again).toEqual(first);
      expect((await app.account.summary(user.id)).code).toBe(first.code);
      const acceptances = async () =>
        (
          await database.admin.query<
            Array<{ acceptances: Array<{ version: string }> }>
          >(
            `SELECT acceptances FROM ${t('referral_participants')} WHERE auth_user_id = $1`,
            [user.id],
          )
        )[0].acceptances.map((a) => a.version);
      expect(await acceptances()).toEqual([REFERRAL_TERMS_VERSION]);

      // An older version was accepted: the link hides until the next copy records the new one.
      await database.admin.query(
        `UPDATE ${t('referral_participants')} SET terms_version = 'old' WHERE auth_user_id = $1`,
        [user.id],
      );
      expect((await app.account.summary(user.id)).code).toBeNull();
      expect(
        await app.account.acceptAndGetCode(user.id, REFERRAL_TERMS_VERSION),
      ).toEqual(first);
      expect(await acceptances()).toEqual([
        REFERRAL_TERMS_VERSION,
        REFERRAL_TERMS_VERSION,
      ]);
    });

    it('refuses a version other than the one in force and gives no code', async () => {
      const user = await person();
      await expect(
        app.account.acceptAndGetCode(user.id, '2000-01-01'),
      ).rejects.toMatchObject({
        response: { code: 'REFERRAL_TERMS_CHANGED' },
      });
      expect((await app.account.summary(user.id)).participant).toBe(false);
    });

    it('gives one code to simultaneous first clicks', async () => {
      const user = await person();
      const codes = await Promise.all(
        [1, 2, 3].map(() =>
          pooled.account.acceptAndGetCode(user.id, REFERRAL_TERMS_VERSION),
        ),
      );
      expect(new Set(codes.map((c) => c.code)).size).toBe(1);
    });
  });

  describe('attribution', () => {
    const referrals = async (referredId: string) =>
      database.admin.query<Array<{ referrer_user_id: string }>>(
        `SELECT referrer_user_id FROM ${t('referrals')} WHERE referred_user_id = $1`,
        [referredId],
      );

    it('keeps the first referrer forever', async () => {
      const { referrer, referred } = await pair();
      const other = await person();
      const { code } = await app.account.acceptAndGetCode(
        other.id,
        REFERRAL_TERMS_VERSION,
      );
      await app.attribution.attribute(referred, code);
      expect(await referrals(referred.id)).toEqual([
        { referrer_user_id: referrer.id },
      ]);
    });

    it('ignores self-referral by user or by the same mailbox, and unknown codes', async () => {
      const user = await person(`jo.ana+x@gmail.com`);
      const { code } = await app.account.acceptAndGetCode(
        user.id,
        REFERRAL_TERMS_VERSION,
      );
      await app.attribution.attribute(user, code);
      const twin = await person(`joana@googlemail.com`);
      await app.attribution.attribute(twin, code);
      await app.attribution.attribute(await person(), 'not-a-code');
      await app.attribution.attribute(await person(), undefined);
      const [{ n }] = await database.admin.query<Array<{ n: string }>>(
        `SELECT COUNT(*) AS n FROM ${t('referrals')}`,
      );
      expect(n).toBe('0');
    });

    it('never throws, even when the database fails', async () => {
      const broken = new ReferralAttributionService(
        { write: () => Promise.reject(new Error('down')) } as never,
        new ReferralRulesService(config as never),
      );
      await expect(
        broken.attribute(await person(), 'abcdefghjkmn'),
      ).resolves.toBeUndefined();
    });
  });

  describe('every way of paying', () => {
    const completed = (ref: string, value: number) => ({
      event: 'OPENPIX:CHARGE_COMPLETED',
      charge: { correlationID: ref, value },
    });

    it('Pix one-off notes and annual plan, by webhook, repeated and simultaneous', async () => {
      const { referrer, referred } = await pair();
      const notes = await intent(referred.id, {
        kind: 'avulso',
        planSlug: null,
        cycle: null,
        units: 10,
        amountCents: 990,
      });
      await pooled.woovi.handleEvent(completed(notes.providerRef, 990));
      await app.commissions.processPending();
      const plan = await intent(referred.id, {
        cycle: 'annual',
        amountCents: 120_000,
      });
      await Promise.all(
        [1, 2, 3, 4].map(() =>
          pooled.woovi.handleEvent(completed(plan.providerRef, 120_000)),
        ),
      );
      await Promise.all(
        [1, 2, 3].map(() => pooled.commissions.processPending()),
      );
      await pooled.woovi.handleEvent(completed(plan.providerRef, 120_000));
      await app.commissions.processPending();
      // Notes bought first earn 10% and leave the 30% for the first plan.
      expect(await amounts(referrer.id)).toEqual([99, 14_000]);
    });

    it('Pix found by the reconciler, then the webhook arrives', async () => {
      const { referrer, referred } = await pair();
      const row = await intent(referred.id, { cycle: 'annual' });
      await app.woovi.reconcilePending();
      await app.woovi.handleEvent(completed(row.providerRef, 10_000));
      await app.commissions.processPending();
      expect(await commissionsOf(referrer.id)).toHaveLength(1);
    });

    it('Pix Automático: first cycle, then renewals', async () => {
      const { referrer, referred } = await pair();
      contractValue = 4_990;
      await intent(referred.id, {
        amountCents: 4_990,
        checkout: {
          method: 'pix',
          brCode: null,
          qrCodeImage: null,
          paymentLinkUrl: 'https://example.test',
          expiresAt: null,
          providerId: 'contract-1',
        },
      });
      const cycle = (id: string) => ({
        event: 'PIX_AUTOMATIC_COBR_COMPLETED',
        globalID: id,
        value: 4_990,
        paymentSubscriptionGlobalID: 'contract-1',
      });
      await app.woovi.handleEvent(cycle('cycle-1'));
      await app.woovi.handleEvent(cycle('cycle-1'));
      await app.commissions.processPending();
      // The next cycle comes a month later.
      await database.admin.query(
        `UPDATE ${t('referral_commissions')} SET paid_at = paid_at - interval '30 days'`,
      );
      await app.woovi.handleEvent(cycle('cycle-2'));
      await app.commissions.processPending();
      expect((await commissionsOf(referrer.id)).map((c) => c.kind)).toEqual([
        'first_monthly',
        'renewal',
      ]);
      expect(await amounts(referrer.id)).toEqual([1_497, 499]);
    });

    it('Pix Automático: one cycle confirmed under two references earns once', async () => {
      const { referrer, referred } = await pair();
      contractValue = 4_990;
      const contract = await intent(referred.id, {
        amountCents: 4_990,
        checkout: {
          method: 'pix',
          brCode: null,
          qrCodeImage: null,
          paymentLinkUrl: 'https://example.test',
          expiresAt: null,
          providerId: 'contract-twice',
        },
      });
      await app.woovi.handleEvent({
        event: 'OPENPIX:CHARGE_COMPLETED',
        charge: {
          correlationID: 'charge-of-cycle',
          value: 4_990,
          subscription: { correlationID: contract.providerRef },
        },
      });
      await app.woovi.handleEvent({
        event: 'PIX_AUTOMATIC_COBR_COMPLETED',
        globalID: 'installment-of-cycle',
        value: 4_990,
        paymentSubscriptionGlobalID: 'contract-twice',
      });
      await app.commissions.processPending();
      expect(await amounts(referrer.id)).toEqual([1_497]);
      const [{ n }] = await database.admin.query<Array<{ n: string }>>(
        `SELECT COUNT(*) AS n FROM ${t('payment_intents')} WHERE referral_sync`,
      );
      expect(n).toBe('0');
    });

    it('the same cycle processed by two workers at once earns once', async () => {
      const { referrer, referred } = await pair();
      const a = await intent(referred.id);
      const b = await intent(referred.id);
      await pooled.store.markPaid(a.id, new Date());
      await pooled.store.markPaid(b.id, new Date());
      await Promise.all([
        pooled.commissions.process(a.id),
        pooled.commissions.process(b.id),
      ]);
      expect(await amounts(referrer.id)).toEqual([3_000]);
    });

    it('takes 20 days, another price or a card charge as another payment', async () => {
      const { referrer, referred } = await pair();
      const at = (day: number) => new Date(Date.UTC(2027, 0, 1 + day));
      await pay(referred.id, {}, at(0));
      await pay(referred.id, {}, at(19));
      await pay(referred.id, {}, at(20));
      await pay(referred.id, { amountCents: 20_000 }, at(21));
      await pay(referred.id, { provider: 'stripe' }, at(22));
      expect(await amounts(referrer.id)).toEqual([3_000, 1_000, 2_000, 1_000]);
    });

    it('card one-off purchase uses what was charged after the coupon', async () => {
      const { referrer, referred } = await pair();
      const row = await intent(referred.id, {
        provider: 'stripe',
        cycle: 'annual',
        amountCents: 120_000,
      });
      const charge = { amountCents: 96_000, currency: 'brl' };
      await app.billing.locked(referred.id, () =>
        app.stripe.complete(row.providerRef, charge),
      );
      await app.billing.locked(referred.id, () =>
        app.stripe.complete(row.providerRef, charge),
      );
      await app.commissions.processPending();
      expect(await commissionsOf(referrer.id)).toMatchObject([
        { base_cents: 96_000, amount_cents: 11_200 },
      ]);
    });

    it('card monthly subscription invoice, redelivered', async () => {
      const { referrer, referred } = await pair();
      const invoice = { id: 'in_1', amountCents: 4_990, paidAt: new Date() };
      await app.stripe.recordSubscriptionInvoice(referred.id, 'solo', invoice);
      await app.stripe.recordSubscriptionInvoice(referred.id, 'solo', invoice);
      await app.commissions.processPending();
      expect(await amounts(referrer.id)).toEqual([1_497]);
    });

    it('two simultaneous first payments give the 30% to only one', async () => {
      const { referrer, referred } = await pair();
      const a = await intent(referred.id);
      const b = await intent(referred.id, { planSlug: 'pro' });
      await pooled.store.markPaid(a.id, new Date());
      await pooled.store.markPaid(b.id, new Date());
      await Promise.all([
        pooled.commissions.process(a.id),
        pooled.commissions.process(b.id),
      ]);
      expect((await amounts(referrer.id)).sort()).toEqual([1_000, 3_000]);
    });

    it('a second workspace of the referred person earns 10%', async () => {
      const { referrer, referred } = await pair();
      const second = await extraWorkspace(referred.id);
      // Same plan, price and week: each workspace is billed on its own.
      await pay(referred.id);
      await pay(second);
      expect(await amounts(referrer.id)).toEqual([3_000, 1_000]);
      expect((await app.account.summary(referrer.id)).signups).toBe(1);
    });

    it('gives the 30% to the first monthly fee, whichever workspace pays it', async () => {
      const { referrer, referred } = await pair();
      const second = await extraWorkspace(referred.id);
      await pay(second, {}, new Date(Date.now() - 2 * DAY));
      await pay(referred.id);
      expect(
        (await commissionsOf(referrer.id)).map((c) => [c.kind, c.amount_cents]),
      ).toEqual([
        ['first_monthly', 3_000],
        ['renewal', 1_000],
      ]);
    });

    it('earns nothing from a workspace of another person where the referred one is a member', async () => {
      const { referrer, referred } = await pair();
      const stranger = await person();
      const theirs = await workspace(stranger.id, stranger.id);
      await member(referred.id, theirs);
      const row = await pay(theirs);
      expect(await commissionsOf(referrer.id)).toEqual([]);
      const [{ flagged }] = await database.admin.query<
        Array<{ flagged: boolean }>
      >(
        `SELECT referral_sync AS flagged FROM ${t('payment_intents')} WHERE id = $1`,
        [row.id],
      );
      expect(flagged).toBe(false);
      // The 30% is still there for their own first payment.
      await pay(referred.id);
      expect(await amounts(referrer.id)).toEqual([3_000]);
    });

    it('two workspaces confirmed at once share one 30%', async () => {
      const { referrer, referred } = await pair();
      const second = await extraWorkspace(referred.id);
      const a = await intent(referred.id);
      const b = await intent(second);
      await pooled.store.markPaid(a.id, new Date());
      await pooled.store.markPaid(b.id, new Date());
      await Promise.all([
        pooled.commissions.process(a.id),
        pooled.commissions.process(b.id),
      ]);
      expect((await amounts(referrer.id)).sort()).toEqual([1_000, 3_000]);
    });

    it('takes a recorded owner and a missing one alike', async () => {
      const { referrer, referred } = await pair();
      // `pair` leaves the first workspace with no owner recorded.
      await pay(referred.id, {}, new Date(Date.now() - 30 * DAY));
      await database.admin.query(
        `UPDATE ${t('tenants')} SET owner_user_id = $1 WHERE id = $1`,
        [referred.id],
      );
      await pay(referred.id);
      expect(await amounts(referrer.id)).toEqual([3_000, 1_000]);
    });

    it('earns nothing from a second workspace of the referrer', async () => {
      const { referrer } = await pair();
      const second = await extraWorkspace(referrer.id);
      await pay(second);
      expect(await commissionsOf(referrer.id)).toEqual([]);
    });

    it('lets go of the payment of a workspace that no longer exists', async () => {
      const { referrer, referred } = await pair();
      const second = await extraWorkspace(referred.id);
      const row = await intent(second);
      await pooled.store.markPaid(row.id, new Date());
      await database.admin.query(`DELETE FROM ${t('tenants')} WHERE id = $1`, [
        second,
      ]);
      // Whether the payment goes with the workspace or stays, nothing is left to retry.
      await app.commissions.processPending();
      expect(await app.db.write(() => app.db.flaggedPayments(10))).toEqual([]);
      expect(await commissionsOf(referrer.id)).toEqual([]);
    });

    it('stops 12 months after the first payment', async () => {
      const { referrer, referred } = await pair();
      await pay(referred.id, {}, new Date('2027-01-15T12:00:00Z'));
      await pay(referred.id, {}, new Date('2028-01-15T11:00:00Z'));
      await pay(referred.id, {}, new Date('2028-01-15T12:00:00Z'));
      expect(await amounts(referrer.id)).toEqual([3_000, 1_000]);
    });

    it('a payment of zero earns nothing and keeps the 30%', async () => {
      const { referrer, referred } = await pair();
      const free = await intent(referred.id);
      await pooled.store.markPaid(free.id, new Date(), 0);
      await app.commissions.processPending();
      await pay(referred.id);
      expect(await amounts(referrer.id)).toEqual([3_000]);
    });

    it('keeps the payment flagged when the commission fails, and retries', async () => {
      const { referrer, referred } = await pair();
      const row = await intent(referred.id);
      await pooled.store.markPaid(row.id, new Date());
      jest
        .spyOn(app.db, 'createCommission')
        .mockRejectedValueOnce(new Error('boom'));
      expect(await app.commissions.processPending()).toBe(0);
      expect(await app.commissions.processPending()).toBe(1);
      expect(await amounts(referrer.id)).toEqual([3_000]);
    });

    it('uses the rules of the day of the payment, even if processed after a change', async () => {
      const { referrer, referred } = await pair();
      const row = await intent(referred.id);
      await pooled.store.markPaid(row.id, new Date());
      rules = { ...rules, firstPaymentPercent: 90, holdDays: 0 };
      await app.commissions.processPending();
      expect(await amounts(referrer.id)).toEqual([3_000]);
      expect((await balance(referrer.id)).pendingCents).toBe(3_000);
    });

    it('changing the environment only affects later payments', async () => {
      const { referrer, referred } = await pair();
      await pay(referred.id, {}, new Date(Date.now() - 25 * DAY));
      rules = { ...rules, recurringPercent: 50, holdDays: 0 };
      await pay(referred.id);
      expect(await amounts(referrer.id)).toEqual([3_000, 5_000]);
      expect((await balance(referrer.id)).pendingCents).toBe(3_000);
    });
  });

  describe('refunds and disputes', () => {
    const card = async (referredId: string) => {
      const row = await intent(referredId, {
        provider: 'stripe',
        cycle: 'annual',
        amountCents: 120_000,
      });
      await pooled.store.markPaid(row.id, new Date());
      return row;
    };
    const reverse = (
      row: PaymentIntent,
      refundedCents: number,
      kind: 'refund' | 'dispute' = 'refund',
    ) =>
      app.reversal.handle({
        kind,
        reference: 'ch_1',
        intentId: row.providerRef,
        tenantId: row.tenantId,
        refundedCents,
        chargedCents: row.amountCents,
      });

    it('partial refund reduces in proportion, a full one cancels', async () => {
      const { referrer, referred } = await pair();
      const row = await card(referred.id);
      await app.commissions.processPending();
      await reverse(row, 30_000);
      await app.commissions.processPending();
      expect(await amounts(referrer.id)).toEqual([10_500]);
      await reverse(row, 120_000);
      await app.commissions.processPending();
      expect(await amounts(referrer.id)).toEqual([0]);
    });

    it('a refund that arrives before the commission is written still counts', async () => {
      const { referrer, referred } = await pair();
      const row = await card(referred.id);
      await reverse(row, 0, 'dispute');
      await app.commissions.processPending();
      expect(await amounts(referrer.id)).toEqual([0]);
    });

    it('a refunded subscription invoice is found by the invoice and keeps the warning', async () => {
      const { referrer, referred } = await pair();
      await app.stripe.recordSubscriptionInvoice(referred.id, 'solo', {
        id: 'in_refunded',
        amountCents: 10_000,
        paidAt: new Date(),
      });
      await app.commissions.processPending();
      await app.reversal.handle({
        kind: 'refund',
        reference: 'ch_2',
        intentId: null,
        invoiceId: 'in_refunded',
        tenantId: referred.id,
        refundedCents: 10_000,
        chargedCents: 10_000,
      });
      await app.commissions.processPending();
      expect(await amounts(referrer.id)).toEqual([0]);
    });

    it('after the payout it becomes a debt that blocks the next one', async () => {
      const { referrer, referred } = await pair();
      const row = await card(referred.id);
      await app.commissions.processPending();
      const now = released();
      const payout = await app.account.requestPayout(
        referrer,
        {
          idempotencyKey: 'k1',
          pixKey: 'rita@example.com',
          challengeId: randomUUID(),
          code: '123456',
        },
        now,
      );
      await app.admin.markPaid(await actor(), payout.id);
      await reverse(row, 120_000);
      await app.commissions.processPending();
      expect((await balance(referrer.id, now)).availableCents).toBe(-14_000);
      await expect(
        app.account.requestPayout(referrer, { idempotencyKey: 'k2' }, now),
      ).rejects.toMatchObject({
        response: { code: 'REFERRAL_BELOW_MINIMUM' },
      });
    });
  });

  describe('payouts', () => {
    const request = (key: string, pixKey = 'rita@example.com') => ({
      idempotencyKey: key,
      pixKey,
      challengeId: randomUUID(),
      code: '123456',
    });
    async function withBalance(amountCents = 10_000) {
      const people = await pair();
      await pay(people.referred.id, { amountCents });
      return people;
    }

    it('takes the whole available balance, only after the hold, and masks the key', async () => {
      const { referrer } = await withBalance();
      await expect(
        app.account.requestPayout(referrer, request('a')),
      ).rejects.toMatchObject({
        response: { code: 'REFERRAL_BELOW_MINIMUM' },
      });
      const now = released();
      const payout = await app.account.requestPayout(
        referrer,
        request('b'),
        now,
      );
      expect(payout).toMatchObject({
        amountCents: 3_000,
        pixKeyMask: 'ri•••@example.com',
        status: 'requested',
      });
      expect(
        await app.account.requestPayout(referrer, request('b'), now),
      ).toEqual(payout);
      expect((await balance(referrer.id, now)).availableCents).toBe(0);
      expect((await app.account.commissions(referrer.id, now))[0].status).toBe(
        'in_payout',
      );
      const [stored] = await database.admin.query<
        Array<{ pix_key_enc: string }>
      >(`SELECT pix_key_enc FROM ${t('referral_payouts')}`);
      expect(stored.pix_key_enc).not.toContain('rita');
    });

    it('asks for the e-mailed code only for a new or changed key', async () => {
      const { referrer, referred } = await withBalance();
      const now = released();
      await expect(
        app.account.requestPayout(
          referrer,
          { idempotencyKey: 'a', pixKey: 'rita@example.com' },
          now,
        ),
      ).rejects.toMatchObject({ response: { code: 'REFERRAL_CODE_REQUIRED' } });
      await expect(
        app.account.requestPayout(
          referrer,
          { ...request('a'), code: '000000' },
          now,
        ),
      ).rejects.toMatchObject({ response: { code: 'REFERRAL_CODE_INVALID' } });
      const first = await app.account.requestPayout(
        referrer,
        request('a'),
        now,
      );
      await app.admin.reject(await actor(), first.id, 'wrong key');
      // Same key: no code.
      await expect(
        app.account.requestPayout(referrer, { idempotencyKey: 'b' }, now),
      ).resolves.toMatchObject({ amountCents: 3_000 });
      expect(referred.id).toBeDefined();
    });

    it('allows one open request even when two arrive together', async () => {
      const { referrer } = await withBalance();
      const now = released();
      const results = await Promise.allSettled([
        pooled.account.requestPayout(referrer, request('x'), now),
        pooled.account.requestPayout(referrer, request('y'), now),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const [{ n }] = await database.admin.query<Array<{ n: string }>>(
        `SELECT COUNT(*) AS n FROM ${t('referral_payouts')}`,
      );
      expect(n).toBe('1');
    });

    it('requires the current terms', async () => {
      const { referrer } = await withBalance();
      await database.admin.query(
        `UPDATE ${t('referral_participants')} SET terms_version = 'old'`,
      );
      await expect(
        app.account.requestPayout(referrer, request('a'), released()),
      ).rejects.toMatchObject({
        response: { code: 'REFERRAL_TERMS_REQUIRED' },
      });
    });

    it('is paid once, and never by its own owner', async () => {
      const { referrer } = await withBalance();
      const now = released();
      const payout = await app.account.requestPayout(
        referrer,
        request('a'),
        now,
      );
      const self = {
        authUserId: referrer.id,
        email: referrer.email,
        ipHash: null,
      };
      await expect(app.admin.markPaid(self, payout.id)).rejects.toMatchObject({
        response: { code: 'REFERRAL_OWN_PAYOUT' },
      });
      await expect(
        app.admin.revealPixKey(self, payout.id),
      ).rejects.toMatchObject({ response: { code: 'REFERRAL_OWN_PAYOUT' } });

      const admin = await actor();
      expect(await app.admin.revealPixKey(admin, payout.id)).toEqual({
        pixKey: 'rita@example.com',
      });
      const clicks = await Promise.allSettled([
        pooled.admin.markPaid(admin, payout.id),
        pooled.admin.markPaid(admin, payout.id),
        pooled.admin.reject(admin, payout.id, 'second thoughts'),
      ]);
      expect(clicks.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
      const audit = await database.admin.query<Array<{ action: string }>>(
        `SELECT action FROM ${t('platform_admin_audit_events')} WHERE target_user_id = $1`,
        [referrer.id],
      );
      expect(audit).toHaveLength(2);
      const overview = await app.admin.overview(admin, now);
      expect(overview.toPay).toEqual([]);
      expect(overview.history).toHaveLength(1);
      expect(overview).toMatchObject({ holdDays: 30 });
      expect(overview.paidThisMonthCount).toBeLessThanOrEqual(1);
      expect(JSON.stringify(overview)).not.toContain('rita@example.com');
    });

    it('gives the balance back when refused', async () => {
      const { referrer } = await withBalance();
      const now = released();
      const payout = await app.account.requestPayout(
        referrer,
        request('a'),
        now,
      );
      await app.admin.reject(await actor(), payout.id, 'wrong key');
      expect((await balance(referrer.id, now)).availableCents).toBe(3_000);
      expect(await app.account.payouts(referrer.id)).toMatchObject([
        { status: 'rejected', rejectReason: 'wrong key' },
      ]);
    });

    it('e-mails the code with the masked key it confirms', async () => {
      const { referrer } = await withBalance();
      await app.account.sendPixKeyCode(referrer, 'rita@example.com');
      expect(otp.request).toHaveBeenLastCalledWith(
        expect.objectContaining({ pixKeyMask: 'ri•••@example.com' }),
      );
    });

    it('is not paid when a refund after the request left a debt', async () => {
      const { referrer } = await withBalance();
      const now = released();
      const payout = await app.account.requestPayout(
        referrer,
        request('a'),
        now,
      );
      const admin = await actor();
      const [{ id }] = (await app.admin.commissions()).data;
      await app.admin.cancelCommission(admin, id, 'Pix returned by hand');
      await expect(app.admin.markPaid(admin, payout.id)).rejects.toMatchObject({
        response: { code: 'REFERRAL_PAYOUT_NEGATIVE_BALANCE' },
      });
      expect((await app.admin.overview(admin)).toPay).toHaveLength(1);
      await app.admin.reject(admin, payout.id, 'refunded payment');
    });

    it('warns the admin when someone referred shares a document', async () => {
      const company = (tenantId: string, taxId: string) =>
        database.admin.query(
          `INSERT INTO ${t('nfse_companies')} (tenant_id, legal_name, tax_id, environment, status)
           VALUES ($1, 'Empresa Fictícia', $2, 'test', 'pending_setup')`,
          [tenantId, taxId],
        );
      const admin = await actor();
      const flags = async () =>
        (await app.admin.overview(admin)).toPay.map((p) => p.sharedDocument);
      const { referrer, referred } = await withBalance();
      await app.account.requestPayout(
        referrer,
        request('a', '11222333000181'),
        released(),
      );
      await company(referred.id, '99888777000100');
      expect(await flags()).toEqual([false]);
      // The same document as the Pix key of the request.
      await company(referred.id, '11222333000181');
      expect(await flags()).toEqual([true]);
      await database.admin.query(
        `DELETE FROM ${t('nfse_companies')} WHERE tax_id = '11222333000181'`,
      );
      // The same document as a company of the referrer.
      await workspace(referrer.id);
      await company(referrer.id, '99888777000100');
      expect(await flags()).toEqual([true]);
      const overview = await app.admin.overview(admin);
      expect(JSON.stringify(overview)).not.toContain('99888777000100');
    });

    it('looks for the shared document in every workspace each one owns', async () => {
      const company = (tenantId: string, taxId: string) =>
        database.admin.query(
          `INSERT INTO ${t('nfse_companies')} (tenant_id, legal_name, tax_id, environment, status)
           VALUES ($1, 'Empresa Fictícia', $2, 'test', 'pending_setup')`,
          [tenantId, taxId],
        );
      const admin = await actor();
      const flags = async () =>
        (await app.admin.overview(admin)).toPay.map((p) => p.sharedDocument);
      const { referrer, referred } = await withBalance();
      await app.account.requestPayout(
        referrer,
        request('a', '11222333000181'),
        released(),
      );
      // A workspace of someone else, where both are only members, does not count.
      const stranger = await person();
      const theirs = await workspace(stranger.id, stranger.id);
      await member(referred.id, theirs);
      await member(referrer.id, theirs);
      await company(theirs, '11222333000181');
      expect(await flags()).toEqual([false]);

      // The same document as a second workspace of each of them.
      const mine = await extraWorkspace(referrer.id);
      const yours = await extraWorkspace(referred.id);
      await company(mine, '55666777000188');
      await company(yours, '55666777000188');
      expect(await flags()).toEqual([true]);
      await database.admin.query(
        `DELETE FROM ${t('nfse_companies')} WHERE tax_id = '55666777000188'`,
      );
      expect(await flags()).toEqual([false]);
      // The Pix key itself, in a second workspace of the referred person.
      await company(yours, '11222333000181');
      expect(await flags()).toEqual([true]);
    });

    it('pages every commission, newest first', async () => {
      const { referrer, referred } = await pair();
      const at = (day: number) => new Date(Date.UTC(2027, 0, 1 + day));
      for (const day of [0, 30, 60]) await pay(referred.id, {}, at(day));
      const first = await app.admin.commissions({ limit: 2 });
      expect(first.pagination.hasMore).toBe(true);
      const second = await app.admin.commissions({
        limit: 2,
        cursor: first.pagination.nextCursor!,
      });
      expect([...first.data, ...second.data].map((c) => c.paidAt)).toEqual(
        [60, 30, 0].map((day) => at(day).toISOString()),
      );
      expect(second.pagination).toMatchObject({
        hasMore: false,
        nextCursor: null,
      });
      expect(referrer.id).toBeDefined();
    });

    it('lets an admin cancel a commission of a returned Pix, once', async () => {
      const { referrer } = await withBalance();
      const admin = await actor();
      const [{ id }] = (await app.admin.commissions()).data;
      await app.admin.cancelCommission(admin, id, 'Pix returned by hand');
      await expect(
        app.admin.cancelCommission(admin, id, 'Pix returned by hand'),
      ).rejects.toMatchObject({
        response: { code: 'REFERRAL_COMMISSION_CANCELLED' },
      });
      expect((await balance(referrer.id, released())).availableCents).toBe(0);
    });
  });

  describe('program off', () => {
    it('takes no one new and earns nothing, but what was earned stays payable', async () => {
      const { referrer, referred, code } = await pair();
      await pay(referred.id);
      rules = { ...rules, enabled: false };

      const late = await person();
      await app.attribution.attribute(late, code);
      await expect(
        app.account.acceptAndGetCode(late.id, REFERRAL_TERMS_VERSION),
      ).rejects.toMatchObject({
        response: { code: 'REFERRAL_PROGRAM_DISABLED' },
      });
      await pay(referred.id);
      expect(await amounts(referrer.id)).toEqual([3_000]);
      const now = released();
      expect((await app.account.summary(referrer.id, now)).code).toBeNull();
      await expect(
        app.account.requestPayout(
          referrer,
          {
            idempotencyKey: 'a',
            pixKey: 'rita@example.com',
            challengeId: randomUUID(),
            code: '123456',
          },
          now,
        ),
      ).resolves.toMatchObject({ amountCents: 3_000 });
      // A payment made while off stays without commission after it is turned on again.
      rules = { ...rules, enabled: true };
      await app.commissions.processPending();
      expect(await commissionsOf(referrer.id)).toHaveLength(1);
    });
  });

  describe('isolation between participants', () => {
    it('never shows e-mail, full name or invoice data of the referred person', async () => {
      const { referrer, referred } = await pair();
      await pay(referred.id);
      const seen = JSON.stringify([
        await app.account.summary(referrer.id),
        await app.account.referred(referrer.id),
        await app.account.commissions(referrer.id),
      ]);
      expect(seen).toContain('Maria S.');
      expect(seen).not.toContain('Souza');
      expect(seen).not.toContain(referred.email);
      expect(seen).not.toContain(referred.id);
      expect(seen).not.toContain('10000');
    });

    it('the runtime role reads only its own rows, and writes none', async () => {
      const mine = await pair();
      const theirs = await pair();
      await pay(mine.referred.id);
      await pay(theirs.referred.id);
      await app.account.requestPayout(
        theirs.referrer,
        {
          idempotencyKey: 'a',
          pixKey: 'rita@example.com',
          challengeId: randomUUID(),
          code: '123456',
        },
        released(),
      );
      const tables = [
        ['referral_participants', 'auth_user_id'],
        ['referrals', 'referrer_user_id'],
        ['referral_commissions', 'referrer_user_id'],
        ['referral_payouts', 'referrer_user_id'],
      ];
      for (const [table, owner] of tables) {
        const read = () =>
          database.runtime.query<Array<{ o: string }>>(
            `SELECT ${owner} AS o FROM ${t(table)}`,
          );
        expect(await read()).toEqual([]);
        const rows = await runWithAuthUser(mine.referrer.id, read);
        expect(rows.every((row) => row.o === mine.referrer.id)).toBe(true);
        // The referred person cannot read the rows about them either.
        expect(await runWithAuthUser(mine.referred.id, read)).toEqual([]);
      }
      await runWithAuthUser(mine.referrer.id, async () => {
        for (const table of ['referral_commissions', 'referral_payouts']) {
          const [, count] = await database.runtime.query<[unknown[], number]>(
            `UPDATE ${t(table)} SET amount_cents = 999999 RETURNING id`,
          );
          expect(count).toBe(0);
        }
        await expect(
          database.runtime.query(
            `INSERT INTO ${t('referrals')} (referrer_user_id, referred_user_id) VALUES ($1, $2)`,
            [mine.referrer.id, randomUUID()],
          ),
        ).rejects.toMatchObject({ driverError: { code: '42501' } });
      });
      const [{ n }] = await runAsSystem('referrals', () =>
        database.runtime.query<Array<{ n: string }>>(
          `SELECT COUNT(*) AS n FROM ${t('referrals')}`,
        ),
      );
      expect(n).toBe('2');
    });
  });
});
