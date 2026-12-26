import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { installRlsConnectionScope } from '@/infra/database/rls-connection-scope';
import { TypeOrmCustomerDirectory } from '@/modules/invoice/infra/typeorm-customer-directory';
import { TypeOrmCustomerMemoryRepository } from './typeorm-customer-memory.repository';
import { TypeOrmIntegrationOperationRepository } from './typeorm-integration-operation.repository';
import { IntegrationCustomerLinkOrmEntity } from './integration-customer-link.orm-entity';
import { IntegrationOperationOrmEntity } from './integration-operation.orm-entity';
import type { NormalizedOperation } from '../domain/connector';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('RLS integration requires a local _test database');
const describePostgres = url ? describe : describe.skip;
jest.setTimeout(60_000);
const schema = `cust_mem_${randomUUID().replaceAll('-', '')}`;
const role = `${schema}_runtime`;
const tenantA = randomUUID();
const tenantB = randomUUID();
const company = { a: randomUUID(), b: randomUUID() };
const connA = randomUUID();
const connA2 = randomUUID();
const connB = randomUUID();
const CPF = '52998224725';
const OTHER_CPF = '11144477735';
const ref = { kind: 'subscriptionId', value: 'sub-1' };
const scope = (
  tenantId: string,
  connectionId: string,
  environment: 'test' | 'live' = 'test',
) => ({ tenantId, connectionId, environment });

const sale = (key: string, subscription: string): NormalizedOperation => ({
  operationKey: key,
  commercialState: 'paid',
  externalRefs: { subscriptionId: subscription },
  occurredAt: new Date('2026-10-29T12:00:00Z'),
  paidAt: new Date('2026-10-29T12:00:00Z'),
  currency: 'BRL',
  amountCents: 4990,
  discountCents: 0,
  customer: null,
  items: [],
  sellerIssuesInvoice: true,
});

describePostgres('customer memory on PostgreSQL with a restricted role', () => {
  let admin: DataSource;
  let runtime: DataSource;
  let memory: TypeOrmCustomerMemoryRepository;
  let ops: TypeOrmIntegrationOperationRepository;
  let directory: TypeOrmCustomerDirectory;
  const t = (name: string) => `"${schema}"."${name}"`;

  beforeAll(async () => {
    admin = new DataSource(
      createTypeOrmOptions({ url: url!, schema, ssl: false, logging: false }),
    );
    await admin.initialize();
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await admin.runMigrations();
    await admin.query(`INSERT INTO ${t('tenants')} (id) VALUES ($1),($2)`, [
      tenantA,
      tenantB,
    ]);
    for (const [tenant, id] of [
      [tenantA, company.a],
      [tenantB, company.b],
    ])
      await admin.query(
        `INSERT INTO ${t('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'F','11222333000181','test')`,
        [id, tenant],
      );
    for (const [id, tenant, co, pub] of [
      [connA, tenantA, company.a, 'pubA'],
      [connA2, tenantA, company.a, 'pubA2'],
      [connB, tenantB, company.b, 'pubB'],
    ])
      await admin.query(
        `INSERT INTO ${t('integration_connections')} (id,tenant_id,company_id,public_id,provider,environment,external_account_id,state,credentials_enc) VALUES ($1,$2,$3,$4,'woovi','test',$4,'active','enc')`,
        [id, tenant, co, pub],
      );
    const password = randomBytes(24).toString('hex');
    await admin.query(
      `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOINHERIT`,
    );
    const [owner]: Array<{ role: string }> = await admin.query(
      'SELECT current_user AS role',
    );
    execFileSync(
      'psql',
      [
        url!,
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
    const runtimeUrl = new URL(url!);
    runtimeUrl.username = role;
    runtimeUrl.password = password;
    const options = createTypeOrmOptions({
      url: runtimeUrl.toString(),
      schema,
      ssl: false,
      logging: false,
    });
    runtime = new DataSource({
      ...options,
      extra: { ...options.extra, max: 4 },
    });
    await runtime.initialize();
    installRlsConnectionScope(runtime);
    memory = new TypeOrmCustomerMemoryRepository(
      runtime.getRepository(IntegrationCustomerLinkOrmEntity),
    );
    ops = new TypeOrmIntegrationOperationRepository(
      runtime.getRepository(IntegrationOperationOrmEntity),
    );
    directory = new TypeOrmCustomerDirectory(runtime);
  });

  afterAll(async () => {
    if (runtime?.isInitialized) await runtime.destroy();
    if (admin?.isInitialized) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.query(`DROP ROLE IF EXISTS "${role}"`);
      await admin.destroy();
    }
  });
  beforeEach(async () => {
    await admin.query(`DELETE FROM ${t('integration_customer_links')}`);
    await admin.query(`DELETE FROM ${t('integration_operations')}`);
    await admin.query(`DELETE FROM ${t('customers')}`);
  });

  it('remembers once per reference, reports what is new or changed, and the last confirmation wins', async () => {
    const s = scope(tenantA, connA);
    expect(
      await memory.remember(s, [ref], { taxId: CPF, email: 'A@x.com' }),
    ).toEqual([ref]);
    // Same document again: nothing changed.
    expect(
      await memory.remember(s, [ref], { taxId: CPF, email: 'a@x.com' }),
    ).toEqual([]);
    const [found] = await memory.find(s, [ref]);
    expect(found).toMatchObject({ taxId: CPF, email: 'a@x.com' });
    // Another customer confirmed later replaces it.
    expect(
      await memory.remember(s, [ref], { taxId: OTHER_CPF, email: null }),
    ).toEqual([ref]);
    expect(await memory.find(s, [ref])).toHaveLength(1);
    expect((await memory.find(s, [ref]))[0]).toMatchObject({
      taxId: OTHER_CPF,
      email: null,
    });
    const rows: Array<{ n: number }> = await admin.query(
      `SELECT count(*)::int AS n FROM ${t('integration_customer_links')}`,
    );
    expect(rows[0].n).toBe(1);
  });

  it('is isolated between workspaces, connections and environments', async () => {
    await memory.remember(scope(tenantA, connA), [ref], {
      taxId: CPF,
      email: null,
    });
    expect(await memory.find(scope(tenantA, connA), [ref])).toHaveLength(1);
    expect(await memory.find(scope(tenantA, connA2), [ref])).toEqual([]);
    expect(await memory.find(scope(tenantA, connA, 'live'), [ref])).toEqual([]);
    expect(await memory.find(scope(tenantB, connB), [ref])).toEqual([]);
    // Another workspace cannot read nor write the row, even naming the connection of the first.
    expect(await memory.find(scope(tenantB, connA), [ref])).toEqual([]);
    await expect(
      memory.remember(scope(tenantB, connA), [ref], {
        taxId: OTHER_CPF,
        email: null,
      }),
    ).rejects.toThrow();
    expect((await memory.find(scope(tenantA, connA), [ref]))[0].taxId).toBe(
      CPF,
    );
  });

  it('lists only the sales of the connection that wait for the document and carry the reference', async () => {
    const mk = (key: string, sub: string, conn = connA, tenant = tenantA) =>
      ops.upsertFromNormalized({
        tenantId: tenant,
        connectionId: conn,
        provider: 'woovi',
        environment: 'test',
        externalAccountId: conn === connB ? 'pubB' : 'pubA',
        normalized: sale(key, sub),
      });
    const waiting = await mk('installment:1', 'sub-1');
    const other = await mk('installment:2', 'sub-2');
    const done = await mk('installment:3', 'sub-1');
    const crossTenant = await mk('installment:4', 'sub-1', connB, tenantB);
    await ops.setFiscal(
      waiting.id,
      tenantA,
      'needs_attention',
      'customer_tax_id_missing',
    );
    await ops.setFiscal(
      other.id,
      tenantA,
      'needs_attention',
      'customer_tax_id_missing',
    );
    await ops.setFiscal(
      done.id,
      tenantA,
      'needs_attention',
      'invoice_rejected',
    );
    await ops.setFiscal(
      crossTenant.id,
      tenantB,
      'needs_attention',
      'customer_tax_id_missing',
    );
    const list = await ops.listWaitingForCustomer({
      tenantId: tenantA,
      connectionId: connA,
      ref: 'subscriptionId',
      value: 'sub-1',
      limit: 10,
    });
    expect(list.map((o) => o.id)).toEqual([waiting.id]);
  });

  it('finds a saved customer by e-mail without case or spaces, at most the limit, per workspace and environment', async () => {
    const remember = (
      tenantId: string,
      taxId: string,
      email: string,
      environment: 'test' | 'live' = 'test',
    ) =>
      directory.remember(
        { tenantId, environment },
        { taxId, name: 'Cliente Exemplo', email },
      );
    await remember(tenantA, CPF, ' Maria@Exemplo.com ');
    await remember(tenantA, OTHER_CPF, 'outra@exemplo.com');
    await remember(tenantB, '11222333000181', 'maria@exemplo.com');
    const a = { tenantId: tenantA, environment: 'test' as const };
    expect(await directory.findByEmail(a, 'MARIA@exemplo.com', 2)).toHaveLength(
      1,
    );
    expect(await directory.findByEmail(a, 'ninguem@exemplo.com', 2)).toEqual(
      [],
    );
    expect(
      await directory.findByEmail(
        { ...a, environment: 'live' },
        'maria@exemplo.com',
        2,
      ),
    ).toEqual([]);
    await remember(tenantA, '11222333000181', 'maria@exemplo.com');
    expect(await directory.findByEmail(a, 'maria@exemplo.com', 2)).toHaveLength(
      2,
    );
    expect(await directory.findByEmail(a, 'maria@exemplo.com', 1)).toHaveLength(
      1,
    );
  });
});
