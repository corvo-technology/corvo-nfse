import { randomUUID } from 'node:crypto';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { Invoice } from '../domain/invoice';
import { TypeOrmInvoiceRepository } from './typeorm-invoice.repository';

jest.setTimeout(60_000);

describePostgres('TypeOrmInvoiceRepository.findScheduleStates', () => {
  let h: PostgresHarness;
  let repo: TypeOrmInvoiceRepository;
  const otherTenantId = randomUUID();
  const otherCompanyId = randomUUID();
  const scheduledFor = new Date('2027-01-12T12:00:00Z');

  async function insert(
    tenantId: string,
    companyId: string,
    environment: 'test' | 'live',
  ) {
    const invoice = Invoice.create(
      {
        companyId,
        environment,
        customer: { taxId: '52998224725', name: 'Cliente Ficticio' },
        service: {
          description: 'Servico',
          code: '060101',
          municipalityCode: '3550308',
        },
        amount: 50,
        competenceDate: new Date('2027-01-12'),
        scheduledFor,
      },
      tenantId,
    );
    await repo.insert(invoice, tenantId);
    return invoice.id;
  }

  beforeAll(async () => {
    h = await createPostgresHarness('schedule_states');
    repo = new TypeOrmInvoiceRepository(h.helper);
    await h.admin.query(`INSERT INTO "${h.schema}".tenants (id) VALUES ($1)`, [
      otherTenantId,
    ]);
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfse_companies (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'Fixture','11222333000181','test')`,
      [otherCompanyId, otherTenantId],
    );
  }, 180_000);
  afterAll(async () => h?.close());

  it('returns only the ids of the tenant and environment asked for', async () => {
    const mine = await insert(h.tenantId, h.companyId, 'test');
    const second = await insert(h.tenantId, h.companyId, 'test');
    const live = await insert(h.tenantId, h.liveCompanyId, 'live');
    const theirs = await insert(otherTenantId, otherCompanyId, 'test');
    const ids = [mine, second, live, theirs, randomUUID()];

    const found = await repo.findScheduleStates(ids, h.tenantId, 'test');
    expect(found.map((row) => row.id).sort()).toEqual([mine, second].sort());
    expect(found[0]).toEqual({
      id: expect.any(String),
      status: 'queued',
      scheduledFor,
      authorizedAt: null,
    });

    expect(
      (await repo.findScheduleStates(ids, h.tenantId, 'live')).map((r) => r.id),
    ).toEqual([live]);
    expect(
      (await repo.findScheduleStates(ids, otherTenantId, 'test')).map(
        (r) => r.id,
      ),
    ).toEqual([theirs]);
    await expect(
      repo.findScheduleStates([], h.tenantId, 'test'),
    ).resolves.toEqual([]);
  });
});
