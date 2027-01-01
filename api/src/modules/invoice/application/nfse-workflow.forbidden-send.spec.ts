import type { ConfigService } from '@nestjs/config';
import { Invoice } from '../domain/invoice';
import { fiscalSnapshotFor } from '../domain/fiscal/__fixtures__/fiscal-snapshot';
import { DpsBuilder } from '../domain/fiscal/dps/dps-builder';
import type { IFiscalSnapshotRepository } from '../domain/fiscal/fiscal-snapshot.repository';
import { portalNfseXml } from '../domain/fiscal/__fixtures__/portal-nfse-xml';
import { InvoiceWebhookPublisher } from './invoice-webhook.publisher';
import { NfseWorkflowService } from './nfse-workflow.service';

jest.mock('./fiscal/fiscal.metrics');

const tenantId = '11111111-1111-4111-8111-111111111111';
const company = {
  id: 'company-1',
  taxId: '11222333000181',
  legalName: 'Empresa Teste',
  municipalReg: '123',
  municipalRegForDps: '123',
  municipalityCode: '3550308',
};
const authorized = {
  accessKey: '43144000000000000000000000000000000000000000000000',
  nfseNumber: 7,
  xmlAuthorized: portalNfseXml({
    providerCnpj: company.taxId,
    amount: '100.00',
    competenceDate: '2026-11-01',
    series: '1',
    number: 7,
  }),
};
/** What `issue()` answers for a 403 that is not a Sefin answer (no body, WAF page, loose JSON). */
const uncertain403 = {
  success: false,
  requiresReconciliation: true,
  errorMessage: 'Forbidden',
};

const certificate = (source: 'own' | 'proxy') => ({
  certificateId: 'cert-1',
  pfxBuffer: Buffer.alloc(0),
  password: '',
  source,
  holder: { taxId: '52998224725', kind: 'cpf', name: 'Maria Procuradora' },
  eventAuthor: { cpf: '52998224725' },
});

describe('NfseWorkflowService: a 403 without a Sefin body on the DPS send', () => {
  const provider = { issue: jest.fn(), queryByDps: jest.fn() };
  const fakes = {
    invoices: {
      findByIdAndTenantId: jest.fn(),
      save: jest.fn(),
      saveDpsInfo: jest.fn(),
      isAccessKeyHeldByAnother: jest.fn(),
      saveSigningTrace: jest.fn(),
    },
    sequences: { reserveNext: jest.fn() },
    companies: { findById: jest.fn() },
    certificates: { forCompany: jest.fn() },
    providers: { resolve: () => provider, isSimulated: () => false },
    // `lifecycle.transition` is where a move to `rejected` refunds the credit and queues the
    // rejection e-mail, so "no `rejected` transition" means neither happened.
    lifecycle: { transition: jest.fn() },
    queues: { add: jest.fn() },
    webhooks: { findByTenantIdAndEvent: jest.fn() },
    outbox: { enqueue: jest.fn(), publishToPayer: jest.fn() },
    documentStorage: { saveXml: jest.fn() },
    profiles: { findEffective: jest.fn() },
    fiscalSnapshots: { findByInvoiceId: jest.fn() },
    config: { getOrThrow: jest.fn(), get: jest.fn() },
    companyRepo: { recordProxyStatus: jest.fn() },
  };
  let service: NfseWorkflowService;

  beforeEach(() => {
    jest.resetAllMocks();
    fakes.companies.findById.mockResolvedValue(company);
    fakes.sequences.reserveNext.mockResolvedValue({ series: '1', number: 7 });
    fakes.profiles.findEffective.mockResolvedValue({
      taxRegime: 'LUCRO_PRESUMIDO',
      specialTaxRegime: null,
    });
    fakes.certificates.forCompany.mockResolvedValue(certificate('own'));
    fakes.fiscalSnapshots.findByInvoiceId.mockImplementation(
      (id: string, t: string) =>
        Promise.resolve(fiscalSnapshotFor(id, t, company.id)),
    );
    fakes.config.getOrThrow.mockReturnValue({ dpsLayout: 'rtc-v1.01' });
    fakes.webhooks.findByTenantIdAndEvent.mockResolvedValue([]);
    fakes.lifecycle.transition.mockResolvedValue(true);
    fakes.companyRepo.recordProxyStatus.mockResolvedValue(undefined);
    service = new NfseWorkflowService(
      fakes.invoices as never,
      fakes.sequences as never,
      fakes.companies as never,
      fakes.certificates as never,
      fakes.providers as never,
      fakes.lifecycle as never,
      fakes.queues as never,
      new InvoiceWebhookPublisher(
        fakes.webhooks as never,
        fakes.outbox as never,
      ),
      fakes.documentStorage as never,
      fakes.profiles as never,
      fakes.fiscalSnapshots as unknown as IFiscalSnapshotRepository,
      new DpsBuilder(),
      fakes.config as unknown as ConfigService,
      undefined,
      undefined,
      fakes.companyRepo as never,
    );
  });

  const invoiceIn = (status: 'queued' | 'reconciliation_required') => {
    const invoice = Invoice.create(
      {
        companyId: company.id,
        customer: null,
        service: {
          description: 'Serviço',
          code: '010601',
          municipalityCode: '3550308',
        },
        amount: 100,
        competenceDate: new Date('2026-11-01'),
        environment: 'live',
      },
      tenantId,
    );
    if (status === 'reconciliation_required') {
      invoice.setDpsInfo('1', 7);
      invoice.setProcessing();
      invoice.transitionTo('reconciliation_required');
    }
    fakes.invoices.findByIdAndTenantId.mockResolvedValue(invoice);
    return invoice;
  };
  const run = (invoice: Invoice, attemptCount?: number) =>
    service.process({
      invoiceId: invoice.id,
      tenantId,
      companyId: company.id,
      ...(attemptCount === undefined ? {} : { attemptCount }),
    });
  const reconciliationJobs = () =>
    (fakes.queues.add.mock.calls as unknown[][]).filter(
      ([queue]) => queue === 'nfse-reconciliation',
    );
  const transitionsTo = (status: string) =>
    (fakes.lifecycle.transition.mock.calls as unknown[][]).filter(
      ([, event]) => (event as { toStatus?: string }).toStatus === status,
    );
  const publishedTypes = () =>
    (fakes.outbox.publishToPayer.mock.calls as unknown[][]).map(
      ([event]) => (event as { type: string }).type,
    );

  it('keeps the note uncertain: reconciliation_required, a retry scheduled, no rejection, e-mail or refund', async () => {
    provider.issue.mockResolvedValue(uncertain403);
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('reconciliation_required');
    expect(reconciliationJobs()).toHaveLength(1);
    expect(transitionsTo('reconciliation_required')).toHaveLength(1);
    // No move to `rejected`: that transition is what returns the credit and sends the e-mail.
    expect(transitionsTo('rejected')).toHaveLength(0);
    expect(publishedTypes()).not.toContain('nfse.invoice.rejected');
    expect(fakes.webhooks.findByTenantIdAndEvent).not.toHaveBeenCalledWith(
      tenantId,
      'nfse.invoice.rejected',
      expect.anything(),
    );
  });

  it('authorizes the note when the next attempt finds or resends it', async () => {
    provider.issue.mockResolvedValueOnce(uncertain403).mockResolvedValueOnce({
      success: true,
      requiresReconciliation: false,
      ...authorized,
    });
    const invoice = invoiceIn('queued');

    await run(invoice);
    expect(invoice.status).toBe('reconciliation_required');
    await run(invoice, 1);

    expect(invoice.status).toBe('authorized');
    expect(provider.issue).toHaveBeenCalledTimes(2);
    expect(transitionsTo('rejected')).toHaveLength(0);
    expect(publishedTypes()).not.toContain('nfse.invoice.rejected');
  });

  it('goes to manual review when it persists to the attempt limit, with no rejection, e-mail or refund', async () => {
    provider.issue.mockResolvedValue(uncertain403);
    const invoice = invoiceIn('reconciliation_required');

    await run(invoice, 5);

    expect(invoice.status).toBe('manual_review');
    expect(reconciliationJobs()).toHaveLength(0);
    expect(transitionsTo('manual_review')).toHaveLength(1);
    expect(transitionsTo('rejected')).toHaveLength(0);
    expect(publishedTypes()).not.toContain('nfse.invoice.rejected');
    expect(publishedTypes()).toContain('nfse.invoice.manual_review');
  });

  it('still retries (no manual review yet) before the attempt limit', async () => {
    provider.issue.mockResolvedValue(uncertain403);
    const invoice = invoiceIn('reconciliation_required');

    await run(invoice, 4);

    expect(invoice.status).toBe('reconciliation_required');
    expect(reconciliationJobs()).toHaveLength(1);
  });

  it('a 403 with a Sefin body is still a rejection, with the transition that refunds the credit', async () => {
    provider.issue.mockResolvedValue({
      success: false,
      requiresReconciliation: false,
      errorCode: 'FISCAL_REJECTED',
      errorMessage: 'Acesso negado',
      refusal: {
        httpStatus: 403,
        sefinResponse: true,
        errors: [{ codigo: 'E9999', descricao: 'Acesso negado' }],
      },
    });
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('rejected');
    expect(transitionsTo('rejected')).toHaveLength(1);
    expect(publishedTypes()).toContain('nfse.invoice.rejected');
    expect(reconciliationJobs()).toHaveLength(0);
  });

  it('a 403 for a missing procuração keeps today behaviour (rejected with the hint)', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockResolvedValue({
      success: false,
      requiresReconciliation: false,
      errorCode: 'FISCAL_REJECTED',
      errorMessage: 'Acesso negado',
      refusal: {
        httpStatus: 403,
        sefinResponse: true,
        errors: [{ descricao: 'Acesso negado' }],
      },
    });
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('rejected');
    expect(invoice.toSnapshot().lastErrorCode).toBe(
      'NFSE_PROXY_NOT_AUTHORIZED',
    );
    expect(transitionsTo('rejected')).toHaveLength(1);
  });

  it('a 403 with no Sefin body is not a missing procuração even with a procurador certificate', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockResolvedValue(uncertain403);
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('reconciliation_required');
    expect(fakes.companyRepo.recordProxyStatus).not.toHaveBeenCalled();
    expect(transitionsTo('rejected')).toHaveLength(0);
  });
});
