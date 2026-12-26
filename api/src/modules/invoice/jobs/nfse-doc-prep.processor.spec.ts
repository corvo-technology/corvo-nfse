import { QUEUE_RETENTION } from '@/infra/redis/queue-retention';
import { Job } from 'bullmq';
import type { LockPort } from '@/infra/redis/lock.port';
import type { IDocumentStorage } from '@/infra/storage/domain/document-storage';
import type { IInvoiceRepository } from '../domain/invoice.repository';
import type { BullmqQueueService } from '@/infra/redis/bullmq-queue.service';
import type { IWebhookConfigRepository } from '@/modules/webhooks-config/domain/webhook-config.repository';
import type { WebhookOutboxService } from '@/modules/webhooks-config/application/webhook-outbox.service';
import type { Invoice } from '../domain/invoice';
import { NfseDocPrepProcessor } from './nfse-doc-prep.processor';
import * as danfse from '../infra/danfse/danfse';
import type { NfseDocPrepJobData } from '@/infra/queues/nfse-doc-prep-job.types';

jest.mock('open-nfse', () => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  return {
    ...jest.requireActual('open-nfse'),
    parseNfseXml: jest.fn(),
    gerarDanfse: jest.fn(),
  };
});

/** Parsed NFS-e with the shape the DANFSe builder reads (issuer address included). */
const fakeNfse = (tpAmb: string | undefined) => ({
  infNFSe: {
    xLocEmi: 'Ourinhos',
    xLocPrestacao: 'Ourinhos',
    emit: {
      enderNac: {
        xLgr: 'Rua A',
        nro: '1',
        xBairro: 'Centro',
        cMun: '3534708',
        UF: 'SP',
        CEP: '19900011',
      },
    },
    DPS: {
      infDPS: {
        tpAmb,
        serv: { locPrest: { cLocPrestacao: '3534708' } },
      },
    },
  },
});

import { Ambiente, parseNfseXml, gerarDanfse } from 'open-nfse';

const fakeLock: LockPort = {
  acquire: jest.fn(),
  release: jest.fn(),
  extend: jest.fn(),
  withLock: jest.fn(),
  withRenewingLock: jest.fn(),
};

const fakeDocStorage: Partial<IDocumentStorage> = {
  exists: jest.fn(),
  getXml: jest.fn(),
  saveXml: jest.fn(),
  savePdf: jest.fn(),
};

const fakeInvoiceRepo: Partial<IInvoiceRepository> = {
  findByIdAndTenantId: jest.fn(),
  markDocumentsReady: jest.fn(),
  updateEmailStatus: jest.fn(),
  hasSubstitute: jest.fn(),
};

const fakeQueueService: Partial<BullmqQueueService> = {
  add: jest.fn(),
};

const fakeWebhookConfigRepo: Partial<IWebhookConfigRepository> = {
  findByTenantIdAndEvent: jest.fn().mockResolvedValue([]),
};

const fakeOutboxService: Partial<WebhookOutboxService> = {
  enqueue: jest.fn(),
  publishToPayer: jest.fn(),
};

function buildInvoice(
  overrides: Partial<{
    id: string;
    tenantId: string;
    companyId: string;
    status: string;
    accessKey: string | null;
    nfseNumber: number | null;
    documentsReadyAt: Date | null;
    emailSnapshot: { send?: boolean };
    customerSnapshot: { email?: string } | null;
  }> = {},
): Invoice {
  return {
    environment: 'live',
    storageEnvironment: 'live',
    toSnapshot: () => ({}),
    id: overrides.id ?? 'inv-1',
    tenantId: overrides.tenantId ?? 'tenant-1',
    companyId: overrides.companyId ?? 'company-1',
    status: (overrides.status ?? 'authorized') as Invoice['status'],
    accessKey:
      overrides.accessKey ?? '12345678901234567890123456789012345678901234',
    nfseNumber: overrides.nfseNumber ?? 42,
    documentsReadyAt: overrides.documentsReadyAt ?? null,
    emailSnapshot: overrides.emailSnapshot,
    customerSnapshot:
      overrides.customerSnapshot === null
        ? null
        : {
            taxId: '11222333000181',
            name: 'Cliente',
            email: 'cliente@example.com',
            ...overrides.customerSnapshot,
          },
    serviceSnapshot: {
      code: '010101',
      description: 'Consultoria',
      municipalityCode: '3550308',
    },
    taxSnapshot: {},
    amount: 1500,
    currency: 'BRL',
    competenceDate: new Date(),
    dpsId: 'dps-1',
    dpsSeries: '1',
    dpsNumber: 1,
    fiscalProvider: 'open-nfse',
    fiscalSchemaVersion: '1.00',
    issuedAt: new Date(),
    authorizedAt: new Date(),
    wasAuthorized: true,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastErrorProvider: null,
    lastEmailStatus: null,
    lastEmailSentAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as unknown as Invoice;
}

function makeJob(
  overrides: Partial<NfseDocPrepJobData> = {},
): Job<NfseDocPrepJobData> {
  return {
    id: 'job-doc-prep-1',
    data: {
      invoiceId: 'inv-1',
      tenantId: 'tenant-1',
      companyId: 'company-1',
      ...overrides,
    },
  } as unknown as Job<NfseDocPrepJobData>;
}

describe('NfseDocPrepProcessor', () => {
  let processor: NfseDocPrepProcessor;

  beforeEach(() => {
    jest.resetAllMocks();

    (fakeLock.acquire as jest.Mock).mockResolvedValue({
      key: 'nfse:doc-prep:inv-1',
      token: 'tok',
      ttlMs: 60_000,
      release: jest.fn(),
    });
    (fakeLock.release as jest.Mock).mockResolvedValue(true);
    (fakeDocStorage.exists as jest.Mock).mockResolvedValue(false);
    (fakeDocStorage.getXml as jest.Mock).mockResolvedValue('<xml>fake</xml>');
    (fakeDocStorage.savePdf as jest.Mock).mockResolvedValue('pdf-key');
    (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(null);
    (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(false);
    (fakeInvoiceRepo.hasSubstitute as jest.Mock).mockResolvedValue(false);
    (fakeQueueService.add as jest.Mock).mockResolvedValue({
      id: 'email-job-1',
    });
    (
      fakeWebhookConfigRepo.findByTenantIdAndEvent as jest.Mock
    ).mockResolvedValue([]);
    (fakeOutboxService.enqueue as jest.Mock).mockResolvedValue(undefined);

    (parseNfseXml as jest.Mock).mockReturnValue(fakeNfse('1'));
    (gerarDanfse as jest.Mock).mockResolvedValue(Buffer.from('%PDF-fake'));
    // These tests check what is handed to the PDF library, not our own renderer.
    jest
      .spyOn(danfse, 'renderInvoicePdf')
      .mockImplementation((nfse, libraryOptions) =>
        gerarDanfse(nfse, libraryOptions),
      );

    processor = new NfseDocPrepProcessor(
      fakeLock,
      fakeDocStorage as IDocumentStorage,
      fakeInvoiceRepo as IInvoiceRepository,
      fakeQueueService as BullmqQueueService,
      fakeWebhookConfigRepo as IWebhookConfigRepository,
      fakeOutboxService as WebhookOutboxService,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  describe('happy path — generates PDF, marks ready, emits webhook and email', () => {
    it('generates PDF from XML and saves it', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );
      (fakeDocStorage.exists as jest.Mock).mockResolvedValue(false);

      await processor.process(makeJob());

      expect(parseNfseXml).toHaveBeenCalledWith('<xml>fake</xml>');
      expect(gerarDanfse).toHaveBeenCalledWith(
        expect.objectContaining({ infNFSe: expect.any(Object) }),
        expect.objectContaining({ ambiente: expect.any(String) }),
      );
      expect(fakeDocStorage.savePdf).toHaveBeenCalledWith(
        'tenant-1',
        'inv-1',
        Buffer.from('%PDF-fake'),
        'live',
      );
    });

    it('marks documents ready with first-write-wins semantics', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );
      (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(true);

      await processor.process(makeJob());

      expect(fakeInvoiceRepo.markDocumentsReady).toHaveBeenCalledTimes(1);
      expect(fakeInvoiceRepo.markDocumentsReady).toHaveBeenCalledWith(
        'inv-1',
        'tenant-1',
        expect.any(Date),
      );
    });

    it('emits nfse.invoice.documents_ready webhook when markDocumentsReady returns true', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ emailSnapshot: { send: true } }),
      );
      (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(true);
      (
        fakeWebhookConfigRepo.findByTenantIdAndEvent as jest.Mock
      ).mockResolvedValue([
        {
          id: 'webhook-1',
          tenantId: 'tenant-1',
          eventType: 'nfse.invoice.documents_ready',
          active: true,
          url: 'https://example.com/hook',
          secret: 'secret',
        },
      ]);

      await processor.process(makeJob());

      expect(fakeOutboxService.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'tenant-1',
          eventType: 'nfse.invoice.documents_ready',
          environment: 'live',
          url: 'https://example.com/hook',
          payload: expect.objectContaining({
            type: 'nfse.invoice.documents_ready',
            data: expect.objectContaining({
              invoiceId: 'inv-1',
              status: 'authorized',
              documentsStatus: 'ready',
              emailStatus: null,
              stage: 'documents_ready',
            }),
          }),
        }),
      );
    });

    it('enqueues nfse-email deliver job when emailSnapshot.send is true', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ emailSnapshot: { send: true } }),
      );
      (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(true);

      await processor.process(makeJob());

      expect(fakeQueueService.add).toHaveBeenCalledWith(
        'nfse-email',
        'deliver',
        { invoiceId: 'inv-1', tenantId: 'tenant-1' },
        expect.objectContaining({
          idempotencyKey: 'email-auto-inv-1',
          attempts: 3,
          backoffMs: 5_000,
          ...QUEUE_RETENTION['nfse-email'],
        }),
      );
    });

    it('queues the automatic e-mail of a test invoice on the test e-mail queue', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue({
        ...buildInvoice({ emailSnapshot: { send: true } }),
        environment: 'test',
      });
      (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(true);

      await processor.process(makeJob());

      expect(fakeQueueService.add).toHaveBeenCalledWith(
        'nfse-email-test',
        'deliver',
        expect.anything(),
        expect.objectContaining({
          idempotencyKey: 'email-auto-inv-1',
          ...QUEUE_RETENTION['nfse-email-test'],
        }),
      );
    });

    it('skips PDF generation when pdf already exists', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );
      (fakeDocStorage.exists as jest.Mock).mockResolvedValue(true);

      await processor.process(makeJob());

      expect(fakeDocStorage.getXml).not.toHaveBeenCalled();
      expect(gerarDanfse).not.toHaveBeenCalled();
      expect(fakeDocStorage.savePdf).not.toHaveBeenCalled();
    });

    it('releases lock on success', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );

      await processor.process(makeJob());

      expect(fakeLock.release).toHaveBeenCalled();
    });
  });

  describe('idempotency — skips work when documents already ready', () => {
    it('returns early when documentsReadyAt is already set', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ documentsReadyAt: new Date() }),
      );

      await processor.process(makeJob());

      expect(fakeDocStorage.exists).not.toHaveBeenCalled();
      expect(fakeInvoiceRepo.markDocumentsReady).not.toHaveBeenCalled();
      expect(fakeQueueService.add).not.toHaveBeenCalled();
    });

    it('skips post-actions when markDocumentsReady returns false (another worker won)', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );
      (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(
        false,
      );

      await processor.process(makeJob());

      expect(fakeOutboxService.enqueue).not.toHaveBeenCalled();
      expect(fakeQueueService.add).not.toHaveBeenCalled();
    });
  });

  describe('guard checks', () => {
    it('skips when invoice is not found', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        null,
      );

      await processor.process(makeJob());

      expect(fakeDocStorage.exists).not.toHaveBeenCalled();
      expect(fakeInvoiceRepo.markDocumentsReady).not.toHaveBeenCalled();
    });

    it('returns early when invoice status is not authorized', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ status: 'pending' }),
      );

      await expect(processor.process(makeJob())).resolves.toBeUndefined();
      expect(fakeDocStorage.exists).not.toHaveBeenCalled();
    });

    it.each(['queued', 'rejected'])(
      'still skips a %s invoice',
      async (status) => {
        (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
          buildInvoice({ status }),
        );

        await processor.process(makeJob());

        expect(fakeDocStorage.exists).not.toHaveBeenCalled();
        expect(fakeInvoiceRepo.markDocumentsReady).not.toHaveBeenCalled();
      },
    );
  });

  describe('invoices cancelled before documents were prepared', () => {
    it.each(['cancelling', 'cancelled'])(
      'generates the PDF and marks documents ready for a %s invoice without enqueuing email',
      async (status) => {
        (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
          buildInvoice({
            status,
            emailSnapshot: { send: true },
          }),
        );
        (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(
          true,
        );

        await processor.process(makeJob());

        expect(fakeDocStorage.savePdf).toHaveBeenCalledWith(
          'tenant-1',
          'inv-1',
          Buffer.from('%PDF-fake'),
          'live',
        );
        expect(fakeInvoiceRepo.markDocumentsReady).toHaveBeenCalledTimes(1);
        expect(fakeQueueService.add).not.toHaveBeenCalled();
        expect(fakeInvoiceRepo.updateEmailStatus).not.toHaveBeenCalled();
      },
    );
  });

  describe('anonymous customer', () => {
    it('completes the flow without an email enqueue when customer snapshot is null', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({
          customerSnapshot: null,
          emailSnapshot: { send: true },
        }),
      );
      (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(true);

      await expect(processor.process(makeJob())).resolves.toBeUndefined();

      expect(fakeInvoiceRepo.markDocumentsReady).toHaveBeenCalledTimes(1);
      expect(fakeQueueService.add).not.toHaveBeenCalled();
    });

    it('still enqueues nothing for email when the customer has no email', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({
          customerSnapshot: { email: undefined },
          emailSnapshot: { send: true },
        }),
      );
      (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(true);

      await expect(processor.process(makeJob())).resolves.toBeUndefined();

      expect(fakeQueueService.add).not.toHaveBeenCalled();
    });
  });

  describe('lock', () => {
    it('acquires lock with correct key and TTL', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );

      await processor.process(makeJob({ invoiceId: 'inv-123' }));

      expect(fakeLock.acquire).toHaveBeenCalledWith('nfse:doc-prep:inv-123', {
        ttlMs: 60_000,
      });
    });

    it('skips without error when lock cannot be acquired', async () => {
      (fakeLock.acquire as jest.Mock).mockResolvedValue(null);
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );

      await processor.process(makeJob());

      expect(fakeInvoiceRepo.findByIdAndTenantId).not.toHaveBeenCalled();
      expect(fakeInvoiceRepo.markDocumentsReady).not.toHaveBeenCalled();
    });

    it('releases lock even when process throws', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockRejectedValue(
        new Error('DB error'),
      );

      await expect(processor.process(makeJob())).rejects.toThrow('DB error');
      expect(fakeLock.release).toHaveBeenCalled();
    });
  });

  describe('ambiente mapping from tpAmb', () => {
    it('maps tpAmb "1" to Producao', async () => {
      (parseNfseXml as jest.Mock).mockReturnValue(fakeNfse('1'));
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );

      await processor.process(makeJob());

      expect(gerarDanfse).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          ambiente: Ambiente.Producao,
          urlConsultaPublica: 'https://adn.nfse.gov.br/contribuintes/consulta',
        }),
      );
    });

    it('maps tpAmb "2" to ProducaoRestrita', async () => {
      (parseNfseXml as jest.Mock).mockReturnValue(fakeNfse('2'));
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );

      await processor.process(makeJob());

      expect(gerarDanfse).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          ambiente: Ambiente.ProducaoRestrita,
          urlConsultaPublica:
            'https://adn.producaorestrita.nfse.gov.br/contribuintes/consulta',
        }),
      );
    });

    it('falls back to Producao when tpAmb is undefined', async () => {
      (parseNfseXml as jest.Mock).mockReturnValue(fakeNfse(undefined));
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice(),
      );

      await processor.process(makeJob());

      expect(gerarDanfse).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          ambiente: Ambiente.Producao,
        }),
      );
    });
  });
});

describe('NfseDocPrepProcessor — PDF reflects the invoice status', () => {
  let processor: NfseDocPrepProcessor;
  let render: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    (fakeLock.acquire as jest.Mock).mockResolvedValue({ key: 'k' });
    (fakeLock.release as jest.Mock).mockResolvedValue(true);
    (fakeDocStorage.getXml as jest.Mock).mockResolvedValue('<xml>fake</xml>');
    (fakeDocStorage.savePdf as jest.Mock).mockResolvedValue('pdf-key');
    (fakeInvoiceRepo.markDocumentsReady as jest.Mock).mockResolvedValue(false);
    (fakeInvoiceRepo.hasSubstitute as jest.Mock).mockResolvedValue(false);
    (
      fakeWebhookConfigRepo.findByTenantIdAndEvent as jest.Mock
    ).mockResolvedValue([]);
    (parseNfseXml as jest.Mock).mockReturnValue(fakeNfse('1'));
    render = jest
      .spyOn(danfse, 'renderInvoicePdf')
      .mockResolvedValue(Buffer.from('%PDF-marked'));
    processor = new NfseDocPrepProcessor(
      fakeLock,
      fakeDocStorage as IDocumentStorage,
      fakeInvoiceRepo as IInvoiceRepository,
      fakeQueueService as BullmqQueueService,
      fakeWebhookConfigRepo as IWebhookConfigRepository,
      fakeOutboxService as WebhookOutboxService,
    );
  });

  afterEach(() => render.mockRestore());

  const statusPassed = (): unknown =>
    (render.mock.calls as [unknown, unknown, { status?: string }][])[0][2]
      .status;

  it('generates a valid invoice without any mark', async () => {
    (fakeDocStorage.exists as jest.Mock).mockResolvedValue(false);
    (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
      buildInvoice(),
    );
    await processor.process(makeJob());
    expect(statusPassed()).toBeUndefined();
  });

  it('generates the PDF of an already cancelled invoice with the CANCELADA mark', async () => {
    (fakeDocStorage.exists as jest.Mock).mockResolvedValue(false);
    (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
      buildInvoice({ status: 'cancelled' }),
    );
    await processor.process(makeJob());
    expect(statusPassed()).toBe('cancelled');
  });

  it('generates the PDF of a substituted invoice with the SUBSTITUÍDA mark', async () => {
    (fakeDocStorage.exists as jest.Mock).mockResolvedValue(false);
    (fakeInvoiceRepo.hasSubstitute as jest.Mock).mockResolvedValue(true);
    (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
      buildInvoice({ status: 'cancelled' }),
    );
    await processor.process(makeJob());
    expect(statusPassed()).toBe('replaced');
  });

  describe('refresh-pdf job', () => {
    const refreshJob = () =>
      ({
        ...makeJob(),
        name: 'refresh-pdf',
      }) as unknown as Job<NfseDocPrepJobData>;

    it('regenerates the stored PDF with the CANCELADA mark', async () => {
      (fakeDocStorage.exists as jest.Mock).mockResolvedValue(true);
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ status: 'cancelled', documentsReadyAt: new Date() }),
      );
      await processor.process(refreshJob());
      expect(statusPassed()).toBe('cancelled');
      expect(fakeDocStorage.savePdf).toHaveBeenCalledWith(
        'tenant-1',
        'inv-1',
        Buffer.from('%PDF-marked'),
        'live',
      );
      expect(fakeInvoiceRepo.markDocumentsReady).not.toHaveBeenCalled();
      expect(fakeQueueService.add).not.toHaveBeenCalled();
    });

    it('regenerates with the SUBSTITUÍDA mark when a substitute exists', async () => {
      (fakeDocStorage.exists as jest.Mock).mockResolvedValue(true);
      (fakeInvoiceRepo.hasSubstitute as jest.Mock).mockResolvedValue(true);
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ status: 'cancelled', documentsReadyAt: new Date() }),
      );
      await processor.process(refreshJob());
      expect(statusPassed()).toBe('replaced');
    });

    it('is safe to run twice: the same PDF overwrites the same object', async () => {
      (fakeDocStorage.exists as jest.Mock).mockResolvedValue(true);
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ status: 'cancelled', documentsReadyAt: new Date() }),
      );
      await processor.process(refreshJob());
      await processor.process(refreshJob());
      expect(fakeDocStorage.savePdf).toHaveBeenCalledTimes(2);
      expect(fakeDocStorage.savePdf).toHaveBeenNthCalledWith(
        2,
        'tenant-1',
        'inv-1',
        Buffer.from('%PDF-marked'),
        'live',
      );
    });

    it('does nothing when the invoice is no longer cancelled', async () => {
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ status: 'authorized' }),
      );
      await processor.process(refreshJob());
      expect(fakeDocStorage.savePdf).not.toHaveBeenCalled();
    });

    it('does not create a PDF for an invoice that never had one', async () => {
      (fakeDocStorage.exists as jest.Mock).mockResolvedValue(false);
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ status: 'cancelled', documentsReadyAt: new Date() }),
      );
      await processor.process(refreshJob());
      expect(fakeDocStorage.savePdf).not.toHaveBeenCalled();
    });

    it('fails to be retried when the documents are still being prepared', async () => {
      (fakeDocStorage.exists as jest.Mock).mockResolvedValue(false);
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        buildInvoice({ status: 'cancelled', documentsReadyAt: null }),
      );
      await expect(processor.process(refreshJob())).rejects.toThrow(
        /still being prepared/,
      );
    });

    it('does nothing for an invoice that was never authorized', async () => {
      const invoice = buildInvoice({ status: 'cancelled' });
      (invoice as unknown as { wasAuthorized: boolean }).wasAuthorized = false;
      (fakeInvoiceRepo.findByIdAndTenantId as jest.Mock).mockResolvedValue(
        invoice,
      );
      await processor.process(refreshJob());
      expect(fakeDocStorage.exists).not.toHaveBeenCalled();
      expect(fakeDocStorage.savePdf).not.toHaveBeenCalled();
    });
  });
});
