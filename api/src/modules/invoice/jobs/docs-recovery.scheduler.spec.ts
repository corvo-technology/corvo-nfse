import { QUEUE_RETENTION } from '@/infra/redis/queue-retention';
import type { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { DocsRecoveryScheduler } from './docs-recovery.scheduler';
import type { IInvoiceRepository } from '../domain/invoice.repository';
import type { IFiscalReconciliationRepository } from '../domain/fiscal/reconciliation/fiscal-reconciliation.repository';
import type { BullmqQueueService } from '@/infra/redis/bullmq-queue.service';
import { reconciliationJobKey } from '../application/reconciliation-job';
import * as scheduledTaskTelemetry from '@/shared/observability/scheduled-task-telemetry';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

describe('DocsRecoveryScheduler', () => {
  const findAuthorizedWithoutDocuments = jest.fn();
  const mockInvoiceRepo: IInvoiceRepository = {
    findByAccessKeyAndTenantId: jest.fn(),
    isAccessKeyHeldByAnother: jest.fn(),
    listPage: jest.fn(),
    findByIdAndTenantId: jest.fn(),
    findByIdempotencyKey: jest.fn(),
    findByTenantId: jest.fn(),
    save: jest.fn(),
    saveDpsInfo: jest.fn(),
    registerCancellationIntent: jest.fn(),
    insert: jest.fn(),
    findPendingReconciliation: jest.fn(),
    existsIdempotencyKey: jest.fn(),
    markDocumentsReady: jest.fn(),
    updateEmailStatus: jest.fn(),
    findAuthorizedWithoutDocuments,
    countQueued: jest.fn(),
    hasIssuedNote: jest.fn(),
    hasSubstitute: jest.fn(),
    findManualReview: jest.fn(),
    setPortalFlag: jest.fn(),
    saveSigningTrace: jest.fn(),
    findScheduleStates: jest.fn(),
  };

  const addMock = jest.fn().mockResolvedValue({
    id: 'job-id',
    queueName: 'nfse-doc-prep',
    jobName: 'prepare',
  });
  const mockQueueService = {
    add: addMock,
    addBulk: jest.fn(),
    schedule: jest.fn(),
    removeRepeatable: jest.fn(),
    getJobStatus: jest.fn(),
    config: {},
    getQueue: jest.fn(),
  } as unknown as BullmqQueueService;

  const findPendingReconciliation =
    mockInvoiceRepo.findPendingReconciliation as jest.Mock;
  const findAuthorizedWithoutReconciliation = jest.fn();
  const mockReconciliationRepo = {
    insert: jest.fn(),
    findByInvoiceId: jest.fn(),
    findAuthorizedWithoutReconciliation,
  } as unknown as IFiscalReconciliationRepository;
  const discovery = {
    discover: jest.fn(() => Promise.resolve([TENANT_A, TENANT_B])),
  } as unknown as TenantWorkDiscovery;
  const scheduler = new DocsRecoveryScheduler(
    discovery,
    mockInvoiceRepo,
    mockQueueService,
    mockReconciliationRepo,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    findPendingReconciliation.mockResolvedValue([]);
    findAuthorizedWithoutDocuments.mockResolvedValue([]);
    findAuthorizedWithoutReconciliation.mockResolvedValue([]);
  });

  it('observes recovery as a scheduled task', async () => {
    const observe = jest.spyOn(scheduledTaskTelemetry, 'observeScheduledTask');
    try {
      await scheduler.handle();
      expect(observe).toHaveBeenCalledWith(
        'invoice.docs-recovery',
        expect.any(Function),
      );
    } finally {
      observe.mockRestore();
    }
  });

  it('asks the repository for eligible reconciliation work under each tenant', async () => {
    const cutoff = Date.now() - 5 * 60 * 1000;
    await scheduler.handle();
    expect(findPendingReconciliation).toHaveBeenCalledTimes(2);
    for (const tenantId of [TENANT_A, TENANT_B]) {
      expect(findPendingReconciliation).toHaveBeenCalledWith(
        tenantId,
        expect.any(Date),
        10,
      );
    }
    expect(
      (
        findPendingReconciliation.mock.calls as [string, Date, number][]
      )[0][1].getTime(),
    ).toBeGreaterThanOrEqual(cutoff);
    expect(addMock).not.toHaveBeenCalled();
  });

  it('dispatches reconciliation references returned by the repository', async () => {
    const row = { id: 'processing', tenantId: TENANT_A, companyId: 'comp-1' };
    findPendingReconciliation.mockImplementation(async (tenantId: string) =>
      tenantId === row.tenantId ? [row] : [],
    );
    await scheduler.handle();
    expect(addMock).toHaveBeenCalledTimes(1);
    expect(addMock).toHaveBeenCalledWith(
      'nfse-reconciliation',
      'recover',
      {
        invoiceId: row.id,
        tenantId: row.tenantId,
        companyId: row.companyId,
        attemptCount: 0,
      },
      {
        idempotencyKey: reconciliationJobKey(row.id, 0),
        attempts: 5,
        backoffMs: 30000,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  });

  describe('reconciliation storm', () => {
    const row = { id: 'inv-1767', tenantId: TENANT_A, companyId: 'comp-1' };
    const getJobStatus = mockQueueService.getJobStatus as jest.Mock;

    it('does not queue a second chain while the invoice has a pending job', async () => {
      findPendingReconciliation.mockImplementation(async (tenantId: string) =>
        tenantId === row.tenantId ? [row] : [],
      );
      for (const state of ['delayed', 'active', 'waiting']) {
        getJobStatus.mockImplementation(async (_queue: string, id: string) =>
          id === reconciliationJobKey(row.id, 1).replace(/:/g, '_')
            ? state
            : null,
        );
        await scheduler.handle();
      }
      expect(addMock).not.toHaveBeenCalled();
    });

    it('over a day of runs a stuck invoice never has more than one chain', async () => {
      // A tiny queue with BullMQ's rule: adding an id that already exists is ignored.
      const pending = new Set<string>();
      addMock.mockImplementation(
        async (
          _q: string,
          _n: string,
          _d: unknown,
          o: { idempotencyKey: string },
        ) => {
          pending.add(o.idempotencyKey.replace(/:/g, '_'));
          return { id: o.idempotencyKey };
        },
      );
      getJobStatus.mockImplementation(async (_q: string, id: string) =>
        pending.has(id) ? 'delayed' : null,
      );
      findPendingReconciliation.mockImplementation(async (tenantId: string) =>
        tenantId === row.tenantId ? [row] : [],
      );

      for (let run = 0; run < 288; run++) await scheduler.handle();

      expect(addMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('test and live use separate queues', () => {
    const getJobStatus = mockQueueService.getJobStatus as jest.Mock;
    afterEach(() => getJobStatus.mockReset());
    const only = (tenant: string, rows: unknown[]) => async (id: string) =>
      id === tenant ? rows : [];

    it('re-queues doc-prep and reconciliation of a test invoice on the test twins and a live one on the live queues', async () => {
      addMock.mockClear();
      getJobStatus.mockResolvedValue(null);
      findPendingReconciliation.mockImplementation(
        only(TENANT_A, [
          {
            id: 'r-live',
            tenantId: TENANT_A,
            companyId: 'c',
            environment: 'live',
          },
          {
            id: 'r-test',
            tenantId: TENANT_A,
            companyId: 'c',
            environment: 'test',
          },
        ]),
      );
      findAuthorizedWithoutDocuments.mockImplementation(
        only(TENANT_A, [
          {
            id: 'd-live',
            tenantId: TENANT_A,
            companyId: 'c',
            environment: 'live',
          },
          {
            id: 'd-test',
            tenantId: TENANT_A,
            companyId: 'c',
            environment: 'test',
          },
        ]),
      );
      findAuthorizedWithoutReconciliation.mockResolvedValue([]);

      await scheduler.handle();

      const queues = (addMock.mock.calls as unknown[][]).map((c) => [
        c[0],
        (c[2] as { invoiceId: string }).invoiceId,
      ]);
      expect(queues).toEqual([
        ['nfse-reconciliation', 'r-live'],
        ['nfse-reconciliation-test', 'r-test'],
        ['nfse-doc-prep', 'd-live'],
        ['nfse-doc-prep-test', 'd-test'],
      ]);
    });

    it('a test chain started before the split (old shared queue) still counts as pending, so no second chain is queued', async () => {
      addMock.mockClear();
      getJobStatus.mockImplementation(async (queue: string) =>
        queue === 'nfse-reconciliation' ? 'delayed' : null,
      );
      findPendingReconciliation.mockImplementation(
        only(TENANT_A, [
          {
            id: 'r-test',
            tenantId: TENANT_A,
            companyId: 'c',
            environment: 'test',
          },
        ]),
      );
      findAuthorizedWithoutDocuments.mockResolvedValue([]);
      findAuthorizedWithoutReconciliation.mockResolvedValue([]);

      await scheduler.handle();

      expect(addMock).not.toHaveBeenCalled();
    });
  });

  it('enqueues a doc-prep job for each invoice returned by the query', async () => {
    const pending = [
      { id: 'inv-1', tenantId: TENANT_A, companyId: 'comp-1' },
      { id: 'inv-2', tenantId: TENANT_B, companyId: 'comp-2' },
    ];
    findAuthorizedWithoutDocuments.mockImplementation(
      async (tenantId: string) =>
        pending.filter((row) => row.tenantId === tenantId),
    );
    addMock.mockResolvedValue({
      id: 'job-id',
      queueName: 'nfse-doc-prep',
      jobName: 'prepare',
    });

    await scheduler.handle();

    expect(findAuthorizedWithoutDocuments).toHaveBeenCalledTimes(2);
    const call = findAuthorizedWithoutDocuments.mock.calls[0] as [
      string,
      Date,
      number,
    ];
    expect(call[0]).toBe(TENANT_A);
    expect(
      (
        findAuthorizedWithoutDocuments.mock.calls[1] as [string, Date, number]
      )[0],
    ).toBe(TENANT_B);
    expect(call[1].getTime()).toBeGreaterThan(
      Date.now() - 5 * 60 * 1000 - 1000,
    );
    expect(call[2]).toBe(10);

    expect(addMock).toHaveBeenCalledTimes(2);
    expect(addMock).toHaveBeenNthCalledWith(
      1,
      'nfse-doc-prep',
      'prepare',
      { invoiceId: 'inv-1', tenantId: TENANT_A, companyId: 'comp-1' },
      {
        idempotencyKey: 'doc-prep:inv-1',
        attempts: 5,
        backoffMs: 10_000,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
    expect(addMock).toHaveBeenNthCalledWith(
      2,
      'nfse-doc-prep',
      'prepare',
      { invoiceId: 'inv-2', tenantId: TENANT_B, companyId: 'comp-2' },
      {
        idempotencyKey: 'doc-prep:inv-2',
        attempts: 5,
        backoffMs: 10_000,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  });

  it('does not enqueue when the query returns an empty array', async () => {
    findAuthorizedWithoutDocuments.mockResolvedValue([]);

    await scheduler.handle();

    expect(addMock).not.toHaveBeenCalled();
  });

  it('continues processing other invoices when one add fails', async () => {
    const pending = [
      { id: 'inv-1', tenantId: TENANT_A, companyId: 'comp-1' },
      { id: 'inv-2', tenantId: TENANT_B, companyId: 'comp-2' },
    ];
    findAuthorizedWithoutDocuments.mockImplementation(
      async (tenantId: string) =>
        pending.filter((row) => row.tenantId === tenantId),
    );
    addMock
      .mockRejectedValueOnce(new Error('redis error'))
      .mockResolvedValueOnce({
        id: 'job-id-2',
        queueName: 'nfse-doc-prep',
        jobName: 'prepare',
      });

    await scheduler.handle();

    expect(addMock).toHaveBeenCalledTimes(2);
    expect(addMock).toHaveBeenNthCalledWith(
      2,
      'nfse-doc-prep',
      'prepare',
      { invoiceId: 'inv-2', tenantId: TENANT_B, companyId: 'comp-2' },
      expect.any(Object),
    );
  });

  it('re-enqueues nfse-fiscal-reconcile for authorized invoices pending reconciliation', async () => {
    const pending = [
      { id: 'inv-1', tenantId: TENANT_A, companyId: 'comp-1' },
      { id: 'inv-2', tenantId: TENANT_B, companyId: 'comp-2' },
    ];
    findAuthorizedWithoutReconciliation.mockImplementation(
      async (tenantId: string) =>
        pending.filter((row) => row.tenantId === tenantId),
    );

    await scheduler.handle();

    expect(findAuthorizedWithoutReconciliation).toHaveBeenCalledTimes(2);
    const firstQuery = findAuthorizedWithoutReconciliation.mock.calls[0] as [
      string,
      Date,
      number,
    ];
    expect(firstQuery[0]).toBe(TENANT_A);
    expect(firstQuery[1].getTime()).toBeGreaterThanOrEqual(
      Date.now() - 5 * 60 * 1000 - 1000,
    );
    expect(firstQuery[1].getTime()).toBeLessThanOrEqual(Date.now());
    expect(firstQuery[2]).toBe(10);
    expect(addMock).toHaveBeenCalledTimes(2);
    expect(addMock).toHaveBeenNthCalledWith(
      1,
      'nfse-fiscal-reconcile',
      'reconcile',
      { invoiceId: 'inv-1', tenantId: TENANT_A, companyId: 'comp-1' },
      {
        idempotencyKey: 'fiscal-reconcile:inv-1',
        attempts: 5,
        backoffMs: 10_000,
        ...QUEUE_RETENTION['nfse-fiscal-reconcile'],
      },
    );
    expect(addMock).toHaveBeenNthCalledWith(
      2,
      'nfse-fiscal-reconcile',
      'reconcile',
      { invoiceId: 'inv-2', tenantId: TENANT_B, companyId: 'comp-2' },
      {
        idempotencyKey: 'fiscal-reconcile:inv-2',
        attempts: 5,
        backoffMs: 10_000,
        ...QUEUE_RETENTION['nfse-fiscal-reconcile'],
      },
    );
  });

  it('keeps queued invoices out of the fiscal reconciliation pass', async () => {
    // queued invoices are owned by the outbox; the reconciliation query only
    // returns authorized invoices that already have a fiscal snapshot.
    findPendingReconciliation.mockResolvedValue([
      { id: 'inv-q', tenantId: TENANT_A, companyId: 'comp-1' },
    ]);
    findAuthorizedWithoutReconciliation.mockResolvedValue([]);

    await scheduler.handle();

    expect(findAuthorizedWithoutReconciliation).toHaveBeenCalledTimes(2);
    const reconcileCalls = addMock.mock.calls.filter(
      (call: unknown[]) => call[0] === 'nfse-fiscal-reconcile',
    );
    expect(reconcileCalls).toHaveLength(0);
  });

  it('gives each tenant only a slice of the per-run cap', async () => {
    const capped = new DocsRecoveryScheduler(
      discovery,
      mockInvoiceRepo,
      mockQueueService,
      mockReconciliationRepo,
      { get: () => 3 } as never,
    );
    const rows = (tenantId: string) =>
      Array.from({ length: 5 }, (_, n) => ({
        id: `${tenantId}-${n}`,
        tenantId,
        companyId: 'comp',
      }));
    findAuthorizedWithoutDocuments.mockImplementation(
      async (t: string, _c: Date, limit: number) => rows(t).slice(0, limit),
    );
    await capped.handle();
    // slice = ceil(3 / 5) = 1: tenant A cannot take the whole budget of 3
    expect(addMock).toHaveBeenCalledTimes(2);
    expect(findAuthorizedWithoutDocuments).toHaveBeenCalledWith(
      TENANT_A,
      expect.any(Date),
      1,
      expect.any(Date),
    );
    expect(findAuthorizedWithoutDocuments).toHaveBeenCalledWith(
      TENANT_B,
      expect.any(Date),
      1,
      expect.any(Date),
    );
  });

  it('starts the next run where the last one stopped', async () => {
    const TENANT_C = '33333333-3333-4333-8333-333333333333';
    const three = {
      discover: jest.fn(() => Promise.resolve([TENANT_A, TENANT_B, TENANT_C])),
    } as unknown as TenantWorkDiscovery;
    const rotating = new DocsRecoveryScheduler(
      three,
      mockInvoiceRepo,
      mockQueueService,
      mockReconciliationRepo,
      { get: () => 2 } as never,
    );
    findPendingReconciliation.mockImplementation(async (t: string) => [
      { id: `${t}-x`, tenantId: t, companyId: 'comp', environment: 'live' },
    ]);
    await rotating.handle();
    await rotating.handle();
    const visited = (findPendingReconciliation.mock.calls as [string][]).map(
      ([t]) => t,
    );
    expect(visited).toEqual([TENANT_A, TENANT_B, TENANT_C, TENANT_A]);
  });

  it('does not queue a second doc-prep job while one is pending, and gives it a stable id', async () => {
    findAuthorizedWithoutDocuments.mockImplementation(async (t: string) =>
      t === TENANT_A
        ? [
            {
              id: 'inv-1',
              tenantId: t,
              companyId: 'c',
              environment: 'live',
            },
          ]
        : [],
    );
    const status = mockQueueService.getJobStatus as jest.Mock;
    status.mockResolvedValueOnce('delayed');
    await scheduler.handle();
    expect(status).toHaveBeenCalledWith('nfse-doc-prep', 'doc-prep_inv-1');
    expect(addMock).not.toHaveBeenCalled();

    status.mockResolvedValue(null);
    await scheduler.handle();
    expect(addMock).toHaveBeenCalledWith(
      'nfse-doc-prep',
      'prepare',
      expect.anything(),
      expect.objectContaining({ idempotencyKey: 'doc-prep:inv-1' }),
    );
  });
});
