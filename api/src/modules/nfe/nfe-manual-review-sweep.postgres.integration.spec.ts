import { makeTestA1 } from '../../../test/fixtures/nfe/test-a1';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from './testing/postgres-harness';
import { createNfeStack, type NfeStack } from './testing/nfe-stack';
import { manualReviewSweepMessage } from './application/nfe-messages';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';

describePostgres('NF-e manual review sweep on PostgreSQL', () => {
  let h: PostgresHarness;
  let s: NfeStack;
  const { pfx, password } = makeTestA1({ cnpj: '11222333000181' });

  beforeAll(async () => {
    h = await createPostgresHarness('nfereviewsweep');
    s = createNfeStack(h, { production: true, certificate: { pfx, password } });
  }, 120000);

  afterAll(async () => {
    await h.close();
  });

  beforeEach(() => {
    s.redis.values.clear();
    s.redis.sets.clear();
    s.hooks.beforeIssue = undefined;
    s.hooks.afterIssue = undefined;
    s.hooks.consult = undefined;
  });

  /** The note sits in manual review since `hoursAgo` hours (the history says when it entered). */
  const toManualReview = async (id: string, hoursAgo: number) => {
    await h.admin.query(
      `UPDATE "${h.schema}".nfe_documents SET status = 'manual_review' WHERE id = $1`,
      [id],
    );
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfe_document_history (tenant_id, document_id, from_status, to_status, created_at)
       VALUES ($1, $2, 'reconciliation_required', 'manual_review', now() - make_interval(hours => $3))`,
      [h.tenantId, id, hoursAgo],
    );
  };

  /** A note whose send never reached the SEFAZ: it has a key, and the SEFAZ answers 217 for it. */
  const neverReached = async (environment: ExecutionEnvironment) => {
    const accepted = await s.intake.submit(
      h.tenantId,
      environment,
      s.input('FAKE-100', environment),
      `never-${Math.random()}`,
    );
    s.hooks.beforeIssue = () => {
      throw new Error('worker killed before the send');
    };
    await expect(
      s.emit.process(accepted.id, h.tenantId, environment),
    ).rejects.toThrow();
    s.hooks.beforeIssue = undefined;
    await s.emit.process(accepted.id, h.tenantId, environment);
    expect((await s.row(accepted.id)).status).toBe('reconciliation_required');
    return accepted.id;
  };

  const credits = async (id: string): Promise<Array<[number, boolean]>> => {
    const rows: Array<{ amount: number; is_reservation: boolean }> =
      await h.admin.query(
        `SELECT amount, is_reservation FROM "${h.schema}".credit_transactions
          WHERE reserved_nfe_document_id = $1 OR related_transaction_id IN (SELECT id FROM "${h.schema}".credit_transactions WHERE reserved_nfe_document_id = $1)
          ORDER BY created_at, id`,
        [id],
      );
    return rows.map((r) => [r.amount, r.is_reservation]);
  };

  const events = (id: string, type: string) =>
    s.deliveries.filter(
      (d) => d.eventType === type && d.data.documentId === id,
    );

  it('the SEFAZ has the note: it is authorized from manual review, once', async () => {
    const id = await s.issue('FAKE-TIMEOUT', 'live');
    await toManualReview(id, 1);
    const doc = await s.consult.sweepManualReview(id, h.tenantId, 'live');
    expect(doc?.status).toBe('authorized');
    await s.consult.sweepManualReview(id, h.tenantId, 'live');
    expect(await credits(id)).toEqual([[-1, false]]);
    expect(events(id, 'nfe.document.authorized')).toHaveLength(1);
  });

  it('the SEFAZ denied it: it ends denied and the credit comes back', async () => {
    const id = await s.issue('FAKE-TIMEOUT', 'live');
    await toManualReview(id, 1);
    s.hooks.consult = (key) => ({
      kind: 'ok',
      value: {
        status: 'denied',
        accessKey: key,
        cStat: '110',
        xMotivo: 'Uso Denegado',
        events: [],
      },
    });
    expect(
      (await s.consult.sweepManualReview(id, h.tenantId, 'live'))?.status,
    ).toBe('denied');
    expect(await credits(id)).toEqual([
      [-1, false],
      [1, false],
    ]);
  });

  it('217 after the waiting time: rejected then discarded, credit back once, one rejected webhook', async () => {
    const id = await neverReached('live');
    await toManualReview(id, 25);
    const number = (await s.row(id)).number;
    const doc = await s.consult.sweepManualReview(id, h.tenantId, 'live', true);
    expect(doc?.status).toBe('discarded');
    const row = await s.row(id);
    expect(row).toMatchObject({
      status: 'discarded',
      last_error_code: 'SEFAZ_KEY_NOT_FOUND',
      last_error_message:
        'O governo confirmou que a nota não existe; crédito devolvido',
      number,
    });
    expect(await credits(id)).toEqual([
      [-1, false],
      [1, false],
    ]);
    expect(events(id, 'nfe.document.rejected')).toHaveLength(1);
    // Run again: nothing changes, no second refund, no second webhook.
    await s.consult.sweepManualReview(id, h.tenantId, 'live', true);
    expect(await credits(id)).toEqual([
      [-1, false],
      [1, false],
    ]);
    expect(events(id, 'nfe.document.rejected')).toHaveLength(1);
    // The number stays out of the discarded notes: it shows up as a numbering gap.
    const gaps = await s.gaps.list(h.tenantId, 'live');
    expect(
      gaps.some((g) => g.start <= Number(number) && g.end >= Number(number)),
    ).toBe(true);
  });

  it('217 before the waiting time: nothing changes', async () => {
    const id = await neverReached('live');
    await toManualReview(id, 2);
    const doc = await s.consult.sweepManualReview(
      id,
      h.tenantId,
      'live',
      false,
    );
    expect(doc?.status).toBe('manual_review');
    expect(await credits(id)).toEqual([[-1, true]]);
  });

  it('a timeout, an unreadable answer or another cStat changes nothing', async () => {
    const id = await neverReached('live');
    await toManualReview(id, 48);
    s.hooks.consult = () => ({ kind: 'uncertain', reason: 'timeout' });
    expect(
      (await s.consult.sweepManualReview(id, h.tenantId, 'live', true))?.status,
    ).toBe('manual_review');
    s.hooks.consult = (key) => ({
      kind: 'ok',
      value: {
        status: 'not_found',
        accessKey: key,
        cStat: '999',
        xMotivo: 'Outra coisa',
        events: [],
      },
    });
    expect(
      (await s.consult.sweepManualReview(id, h.tenantId, 'live', true))?.status,
    ).toBe('manual_review');
    expect(await credits(id)).toEqual([[-1, true]]);
  });

  it('an open breaker for the authority changes nothing and asks nothing', async () => {
    const id = await neverReached('live');
    await toManualReview(id, 48);
    await s.breaker.recordFailure('live', 'nfe-sp-1');
    await s.breaker.recordFailure('live', 'nfe-sp-1');
    const consult = jest.spyOn(s.fake.consult, 'consultByKey');
    expect(
      (await s.consult.sweepManualReview(id, h.tenantId, 'live', true))?.status,
    ).toBe('manual_review');
    expect(consult).not.toHaveBeenCalled();
    consult.mockRestore();
  });

  it('never resends the XML, even for a note the SEFAZ does not know', async () => {
    const id = await neverReached('live');
    await toManualReview(id, 48);
    const issue = jest.spyOn(s.fake.issuer, 'issue');
    await s.consult.sweepManualReview(id, h.tenantId, 'live', false);
    expect(issue).not.toHaveBeenCalled();
    issue.mockRestore();
  });

  it('a note that is not in manual review is left alone', async () => {
    const id = await s.issue('FAKE-100', 'live');
    const doc = await s.consult.sweepManualReview(id, h.tenantId, 'live', true);
    expect(doc?.status).toBe('authorized');
    expect(await credits(id)).toEqual([[-1, false]]);
  });

  it('the repository lists notes in manual review with the time they entered it', async () => {
    const id = await neverReached('test');
    await toManualReview(id, 30);
    const found = await s.documents.findManualReview(
      h.tenantId,
      new Date(Date.now() - 30 * 86_400_000),
      50,
    );
    const ref = found.find((f) => f.id === id);
    expect(ref?.environment).toBe('test');
    expect(
      Date.now() - new Date(ref?.reviewSince ?? 0).getTime(),
    ).toBeGreaterThanOrEqual(30 * 3_600_000 - 5000);
    expect(
      await s.documents.findManualReview(h.tenantId, new Date(), 50, 'old'),
    ).toEqual(expect.arrayContaining([expect.objectContaining({ id })]));
    expect(
      (await s.documents.findManualReview(h.tenantId, new Date(), 50)).some(
        (f) => f.id === id,
      ),
    ).toBe(false);
  });

  it('the sweep message is one per note and bucket', () => {
    const ref = {
      id: 'd1',
      tenantId: 't',
      companyId: 'c',
      environment: 'live' as const,
    };
    expect(manualReviewSweepMessage(ref, 7, true).dedupeKey).toBe(
      manualReviewSweepMessage(ref, 7, false).dedupeKey,
    );
    expect(manualReviewSweepMessage(ref, 8, true).dedupeKey).not.toBe(
      manualReviewSweepMessage(ref, 7, true).dedupeKey,
    );
  });
});
