import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { installRlsConnectionScope } from '@/infra/database/rls-connection-scope';
import {
  getDatabaseScope,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { TypeOrmUnitOfWork } from '@/infra/persistence/typeorm/typeorm-unit-of-work';
import {
  CREDITS_USAGE_CHANGED,
  creditsUsageChanged,
  type CreditsUsageChangedEvent,
} from '@/modules/billing/application/credits-usage.events';
import { TypeOrmBillingRepository } from '@/modules/billing/infra/typeorm-billing.repository';
import { CreditsLowNotifier } from '@/modules/credits-alerts/credits-low.notifier';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { Invoice } from '../domain/invoice';
import { InvoiceEvent } from '../domain/invoice-event';
import { InvoiceLifecycleService } from './invoice-lifecycle.service';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('RLS integration requires a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `credits_low_${randomUUID().replaceAll('-', '')}`;
const role = `${schema}_runtime`;
const tenant = randomUUID();

/** Lets the fire-and-forget emission (and a listener that should never run) settle. */
const settle = () => new Promise((done) => setTimeout(done, 100));

describePostgres(
  'credits-low warning for an invoice submitted inside an outer transaction',
  () => {
    let admin: DataSource;
    let runtime: DataSource;
    let context: TypeOrmTransactionContext;
    let unitOfWork: TypeOrmUnitOfWork;
    let billing: TypeOrmBillingRepository;
    let lifecycle: InvoiceLifecycleService;
    let notifier: CreditsLowNotifier;
    let emitter: EventEmitter2;
    let eventBus: ApplicationEventBus;
    let email: { enqueueCreditsLow: jest.Mock };
    let locks: { acquire: jest.Mock };
    let usage: { status: jest.Mock };
    let cache: { delete: jest.Mock };
    let listenerRuns: Array<{
      managerVisible: boolean;
      scope: unknown;
      tenantSetting: string | null;
    }>;
    let listenerDone: Promise<void>;
    let markDone: () => void;
    let warn: jest.SpyInstance;
    /** When set, the real listener waits for it before reading (to run it after the outer release). */
    let gate: Promise<void> | null;

    beforeAll(async () => {
      if (!url) throw new Error('Test database URL is required');
      admin = new DataSource(
        createTypeOrmOptions({ url, schema, ssl: false, logging: false }),
      );
      await admin.initialize();
      await admin.query(`CREATE SCHEMA "${schema}"`);
      await admin.runMigrations();
      await admin.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1)`, [
        tenant,
      ]);
      // Stands in for the invoice row: written inside the outer transaction.
      await admin.query(
        `CREATE TABLE "${schema}".credits_low_test_notes (id text PRIMARY KEY)`,
      );
      // Stands in for the credit reservation: written in the same outer transaction too.
      await admin.query(
        `CREATE TABLE "${schema}".credits_low_test_reservations (id text PRIMARY KEY)`,
      );
      const password = randomBytes(24).toString('hex');
      await admin.query(
        `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOINHERIT`,
      );
      const [owner]: Array<{ role: string }> = await admin.query(
        'SELECT current_user AS role',
      );
      if (!owner) throw new Error('Migration owner was not returned');
      execFileSync(
        'psql',
        [
          url,
          '-w',
          '-v',
          `runtime_role=${role}`,
          '-v',
          `migration_role=${owner.role}`,
          '-v',
          `app_schema=${schema}`,
          '-f',
          resolve(process.cwd(), 'scripts/provision-runtime-role.sql'),
        ],
        { stdio: 'pipe' },
      );
      await admin.query(
        `GRANT SELECT, INSERT ON "${schema}".credits_low_test_notes TO "${role}"`,
      );
      await admin.query(
        `GRANT SELECT, INSERT ON "${schema}".credits_low_test_reservations TO "${role}"`,
      );
      const runtimeUrl = new URL(url);
      runtimeUrl.username = role;
      runtimeUrl.password = password;
      const options = createTypeOrmOptions({
        url: runtimeUrl.toString(),
        schema,
        ssl: false,
        logging: false,
      });
      // A small pool: a listener holding the outer connection would starve it.
      runtime = new DataSource({
        ...options,
        extra: { ...options.extra, max: 3 },
      });
      await runtime.initialize();
      installRlsConnectionScope(runtime);
    }, 60000);

    afterAll(async () => {
      if (runtime?.isInitialized) await runtime.destroy();
      if (admin?.isInitialized) {
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await admin.query(`DROP ROLE IF EXISTS "${role}"`);
        await admin.destroy();
      }
    });

    beforeEach(() => {
      context = new TypeOrmTransactionContext();
      unitOfWork = new TypeOrmUnitOfWork(runtime, context);
      billing = new TypeOrmBillingRepository(runtime, context);
      emitter = new EventEmitter2();
      eventBus = new ApplicationEventBus(emitter);
      cache = { delete: jest.fn().mockResolvedValue(undefined) };
      email = { enqueueCreditsLow: jest.fn().mockResolvedValue(undefined) };
      // The marker of the real notifier: one acquire per key, like the Redis lock.
      const taken = new Set<string>();
      locks = {
        acquire: jest.fn(async (key: string) =>
          taken.has(key) ? null : (taken.add(key), { key }),
        ),
      };
      listenerRuns = [];
      gate = null;
      listenerDone = new Promise((done) => (markDone = done));
      // 8 of 10 used: the warning is due. The read goes through the real billing repository and
      // the real transaction context, so a released outer query runner fails exactly as in CORVO-M.
      usage = {
        status: jest.fn(async (tenantId: string) => {
          const manager = context.getManager() ?? runtime.manager;
          const [row] = await manager.query<Array<{ t: string | null }>>(
            "SELECT current_setting('app.current_tenant_id', true) AS t",
          );
          listenerRuns.push({
            managerVisible: context.getManager() !== undefined,
            scope: getDatabaseScope(),
            tenantSetting: row?.t ?? null,
          });
          await billing.payerOf(tenantId);
          return {
            plan: { name: 'Gratuito' },
            unlimited: false,
            shared: null,
            services: { included: 10, used: 8, reserved: 0 },
            products: { included: 0, used: 0, reserved: 0 },
            period: {
              id: 'period-1',
              periodEnd: new Date(Date.now() + 10 * 86_400_000),
            },
          };
        }),
      };
      notifier = new CreditsLowNotifier(
        usage as never,
        {
          emailsFor: jest.fn().mockResolvedValue(['admin@example.com']),
        } as never,
        email as never,
        locks as never,
        { perDay: jest.fn().mockResolvedValue(null) } as never,
        { isOn: jest.fn().mockReturnValue(false) } as never,
      );
      warn = jest
        .spyOn(
          (notifier as unknown as { logger: { warn: () => void } }).logger,
          'warn',
        )
        .mockImplementation(() => undefined);
      emitter.on(CREDITS_USAGE_CHANGED, (event: CreditsUsageChangedEvent) => {
        void (gate ?? Promise.resolve())
          .then(() => notifier.onUsageChanged(event))
          .finally(markDone);
      });
      lifecycle = new InvoiceLifecycleService(
        unitOfWork,
        cache as never,
        {
          reserve: jest.fn(async () => {
            await context
              .getManager()!
              .query(
                `INSERT INTO "${schema}".credits_low_test_reservations (id) VALUES ($1)`,
                [randomUUID()],
              );
            return 'period-1';
          }),
        } as never,
        billing,
        { enqueue: jest.fn().mockResolvedValue(true) } as never,
        {
          findByIdempotencyKey: jest.fn().mockResolvedValue(null),
          insert: jest.fn(async (invoice: Invoice) => {
            await context
              .getManager()!
              .query(
                `INSERT INTO "${schema}".credits_low_test_notes (id) VALUES ($1)`,
                [invoice.id],
              );
          }),
        } as never,
        { save: jest.fn().mockResolvedValue(undefined) } as never,
        { save: jest.fn().mockResolvedValue({ id: randomUUID() }) } as never,
        eventBus,
      );
    });

    afterEach(() => warn.mockRestore());

    const entry = () => {
      const invoice = Invoice.create(
        {
          companyId: randomUUID(),
          environment: 'live',
          customer: { taxId: '52998224725', name: 'Cliente Ficticio' },
          service: {
            description: 'Servico de teste',
            code: '060101',
            municipalityCode: '3550308',
          },
          amount: 50,
          competenceDate: new Date('2026-10-13'),
        },
        tenant,
      );
      return {
        invoice,
        event: InvoiceEvent.create(invoice.id, null, 'queued'),
        requestHash: 'hash',
      };
    };
    const noteExists = async (id: string) =>
      (
        await admin.query<unknown[]>(
          `SELECT 1 FROM "${schema}".credits_low_test_notes WHERE id = $1`,
          [id],
        )
      ).length === 1;
    const reservations = async () =>
      (
        await admin.query<unknown[]>(
          `SELECT 1 FROM "${schema}".credits_low_test_reservations`,
        )
      ).length;
    /** What the ScheduleRunner does: the tenant scope wraps one transaction for the whole run. */
    const asScheduleRunner = <T>(work: () => Promise<T>) =>
      runWithTenant(tenant, () => unitOfWork.execute(work));

    it('reproduces CORVO-M: a listener that reads after the outer runner is released fails', async () => {
      let listenerError: unknown;
      let release!: () => void;
      const held = new Promise<void>((done) => (release = done));
      emitter.removeAllListeners(CREDITS_USAGE_CHANGED);
      emitter.on(CREDITS_USAGE_CHANGED, () => {
        void held
          .then(() => billing.payerOf(tenant))
          .catch((error: unknown) => {
            listenerError = error;
          })
          .finally(markDone);
      });
      await asScheduleRunner(async () => {
        // The old behavior: publishes right after the inner unit of work, before the outer commit.
        eventBus.publishBestEffort(creditsUsageChanged(tenant));
      });
      release();
      await listenerDone;
      expect((listenerError as Error).name).toBe(
        'QueryRunnerAlreadyReleasedError',
      );
    });

    it('submitBatch inside the outer transaction: the real listener, held until the outer commit and release, sends one warning', async () => {
      let release!: () => void;
      gate = new Promise<void>((done) => (release = done));
      const one = entry();
      await asScheduleRunner(() => lifecycle.submitBatch(tenant, [one]));
      // The outer transaction has committed and its query runner is released: only now the listener reads.
      expect(usage.status).not.toHaveBeenCalled();
      release();
      await listenerDone;
      expect(warn).not.toHaveBeenCalled();
      expect(usage.status).toHaveBeenCalledTimes(1);
      expect(listenerRuns[0]).toMatchObject({ managerVisible: false });
      expect(email.enqueueCreditsLow).toHaveBeenCalledTimes(1);
      expect(await noteExists(one.invoice.id)).toBe(true);
    });

    it('sends one warning, read on a new connection after the outer commit', async () => {
      const one = entry();
      await asScheduleRunner(async () => {
        await lifecycle.submitBatch(tenant, [one]);
        await settle();
        // Nothing before the commit: no event, no read, no cache invalidation.
        expect(usage.status).not.toHaveBeenCalled();
        expect(cache.delete).not.toHaveBeenCalled();
        expect(await noteExists(one.invoice.id)).toBe(false);
      });
      await listenerDone;
      expect(await noteExists(one.invoice.id)).toBe(true);
      expect(cache.delete).toHaveBeenCalledWith(`credit:balance:${tenant}`);
      expect(usage.status).toHaveBeenCalledTimes(1);
      expect(listenerRuns[0]).toMatchObject({
        managerVisible: false,
        tenantSetting: tenant,
        scope: { tenantId: tenant },
      });
      expect(email.enqueueCreditsLow).toHaveBeenCalledTimes(1);
      expect(email.enqueueCreditsLow).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'admin@example.com', remaining: 2 }),
      );
      expect(warn).not.toHaveBeenCalled();
    });

    it('does not warn when the outer transaction rolls back', async () => {
      const one = entry();
      await expect(
        asScheduleRunner(async () => {
          await lifecycle.submitBatch(tenant, [one]);
          throw new Error('a later schedule failed');
        }),
      ).rejects.toThrow('a later schedule failed');
      await settle();
      expect(usage.status).not.toHaveBeenCalled();
      expect(email.enqueueCreditsLow).not.toHaveBeenCalled();
      expect(cache.delete).not.toHaveBeenCalled();
      expect(await noteExists(one.invoice.id)).toBe(false);
    });

    it('publishes at once when there is no outer transaction', async () => {
      const one = entry();
      await runWithTenant(tenant, () => lifecycle.submitBatch(tenant, [one]));
      await listenerDone;
      expect(await noteExists(one.invoice.id)).toBe(true);
      expect(email.enqueueCreditsLow).toHaveBeenCalledTimes(1);
    });

    it('a repeated event does not send a second e-mail', async () => {
      await asScheduleRunner(() => lifecycle.submitBatch(tenant, [entry()]));
      await listenerDone;
      await notifier.onUsageChanged(creditsUsageChanged(tenant));
      await notifier.onUsageChanged(creditsUsageChanged(tenant));
      expect(email.enqueueCreditsLow).toHaveBeenCalledTimes(1);
    });

    it('a failing listener neither undoes the invoice nor reaches the caller, and is logged with the tenant', async () => {
      usage.status.mockRejectedValue(new Error('billing is down'));
      const one = entry();
      const before = await reservations();
      await expect(
        asScheduleRunner(() => lifecycle.submitBatch(tenant, [one])),
      ).resolves.toEqual([{ ok: true }]);
      await listenerDone;
      expect(await noteExists(one.invoice.id)).toBe(true);
      // The reservation written by the same transaction is not undone by the listener failure.
      expect(await reservations()).toBe(before + 1);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'credits_low_listener_failed',
          eventName: CREDITS_USAGE_CHANGED,
          tenantId: tenant,
          error: 'billing is down',
        }),
      );
    });
  },
);
