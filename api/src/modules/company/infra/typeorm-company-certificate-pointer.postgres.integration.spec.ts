import { randomUUID } from 'node:crypto';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { CertificateOrmEntity } from '@/modules/certificate/infra/certificate.orm-entity';
import { TypeOrmCertificateRepository } from '@/modules/certificate/infra/typeorm-certificate.repository';
import { CompanyOrmEntity } from './company.orm-entity';
import { TypeOrmCompanyRepository } from './typeorm-company.repository';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describePostgres('company pointer to a certificate (real PostgreSQL)', () => {
  let h: PostgresHarness;
  let companies: TypeOrmCompanyRepository;
  let certificates: TypeOrmCertificateRepository;
  const q = (table: string) => `"${h.schema}".${table}`;
  const otherTenant = randomUUID();

  const insertCertificate = async (
    id: string,
    options: {
      tenantId?: string;
      environment?: 'live' | 'test';
      status?: string;
      deleted?: boolean;
    } = {},
  ): Promise<void> => {
    await h.admin.query(
      `INSERT INTO ${q('nfse_certificates')} (id, company_id, tenant_id, environment, purpose, holder_kind, serial_number, issuer, subject, fingerprint, valid_from, valid_until, status, deleted_at, encrypted_blob, encrypted_dek, dek_iv)
       VALUES ($1::uuid, NULL, $2::uuid, $3, 'proxy', 'unknown', '01', 'CN=AC', 'CN=X', $1::uuid::text, now() - interval '400 days', now() + interval '300 days', $4, ${options.deleted ? 'now()' : 'NULL'}, '\\x00', '\\x00', '\\x00')`,
      [
        id,
        options.tenantId ?? h.tenantId,
        options.environment ?? 'live',
        options.status ?? 'active',
      ],
    );
  };
  const pointerOf = async () =>
    (
      await h.admin.query<Array<{ certificate_id: string | null }>>(
        `SELECT certificate_id FROM ${q('nfse_companies')} WHERE id = $1`,
        [h.liveCompanyId],
      )
    )[0]?.certificate_id ?? null;
  const point = (certificateId: string) =>
    runWithTenant(h.tenantId, () =>
      companies.pointToCertificate(
        h.liveCompanyId,
        h.tenantId,
        'live',
        certificateId,
      ),
    );

  beforeAll(async () => {
    h = await createPostgresHarness('company_pointer');
    companies = new TypeOrmCompanyRepository(
      h.runtime.getRepository(CompanyOrmEntity),
      h.transactions,
    );
    certificates = new TypeOrmCertificateRepository(
      h.runtime.getRepository(CertificateOrmEntity),
      h.transactions,
    );
    await h.admin.query(`INSERT INTO ${q('tenants')} (id) VALUES ($1)`, [
      otherTenant,
    ]);
  }, 180000);
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    await h.admin.query(
      `UPDATE ${q('nfse_companies')} SET certificate_id = NULL, proxy_status = 'unknown'`,
    );
    await h.admin.query(`DELETE FROM ${q('nfse_certificates')}`);
  });

  it('points to an active certificate of the same tenant and environment', async () => {
    const id = randomUUID();
    await insertCertificate(id);
    expect(await point(id)).toBe(true);
    expect(await pointerOf()).toBe(id);
  });

  it.each([
    ['revoked', { status: 'revoked' }],
    ['expired', { status: 'expired' }],
    ['deleted', { deleted: true }],
    ['of the other environment', { environment: 'test' as const }],
  ])('does not point to a certificate that is %s', async (_name, options) => {
    const id = randomUUID();
    await insertCertificate(id, options);
    expect(await point(id)).toBe(false);
    expect(await pointerOf()).toBeNull();
  });

  it('does not point to a certificate of another tenant, nor to one that does not exist', async () => {
    const foreign = randomUUID();
    await insertCertificate(foreign, { tenantId: otherTenant });
    expect(await point(foreign)).toBe(false);
    expect(await point(randomUUID())).toBe(false);
    expect(await pointerOf()).toBeNull();
  });

  it('a pointing that races a revoke is refused: the revoker locks the row first and the pointer waits', async () => {
    const id = randomUUID();
    await insertCertificate(id);
    let locked!: () => void;
    const hasLock = new Promise<void>((resolve) => (locked = resolve));

    // What removeProxy does: lock, count, revoke, commit.
    const revoker = runWithTenant(h.tenantId, () =>
      h.unitOfWork.execute(async () => {
        await certificates.lockForUpdate(id, h.tenantId, 'live');
        locked();
        await sleep(400);
        const using = await certificates.countCompaniesUsing(
          id,
          h.tenantId,
          'live',
        );
        expect(using).toBe(0);
        const cert = await certificates.findById(id, h.tenantId, 'live');
        cert!.markRevoked();
        cert!.markDeleted();
        await certificates.save(cert!, h.tenantId, 'live');
      }),
    );
    await hasLock;
    const started = Date.now();
    const pointed = await point(id); // waits for the revoker's commit
    await revoker;

    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
    expect(pointed).toBe(false);
    expect(await pointerOf()).toBeNull();
  });

  it('recordProxyStatus writes only while the company still points to the certificate that signed', async () => {
    const oldId = randomUUID();
    const newId = randomUUID();
    await insertCertificate(oldId);
    await insertCertificate(newId);
    await point(newId); // replaceProxy already moved the company
    const statusOf = async () =>
      (
        await h.admin.query<Array<{ proxy_status: string }>>(
          `SELECT proxy_status FROM ${q('nfse_companies')} WHERE id = $1`,
          [h.liveCompanyId],
        )
      )[0]?.proxy_status;
    const record = (certificateId: string) =>
      runWithTenant(h.tenantId, () =>
        companies.recordProxyStatus(
          h.liveCompanyId,
          h.tenantId,
          'live',
          certificateId,
          'problem',
          'sem procuração',
        ),
      );

    await record(oldId); // an issuance still in flight with the old certificate
    expect(await statusOf()).toBe('unknown');
    await record(newId);
    expect(await statusOf()).toBe('problem');
  });
});
