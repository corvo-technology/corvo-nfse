import type { ConfigService } from '@nestjs/config';
import { ForbiddenError, NetworkError } from 'open-nfse';
import { Invoice } from '../domain/invoice';
import { fiscalSnapshotFor } from '../domain/fiscal/__fixtures__/fiscal-snapshot';
import { DpsBuilder } from '../domain/fiscal/dps/dps-builder';
import type { IFiscalSnapshotRepository } from '../domain/fiscal/fiscal-snapshot.repository';
import { InvoiceWebhookPublisher } from './invoice-webhook.publisher';
import { isPortalOutage } from './fiscal-portal-breaker';
import { NfseWorkflowService } from './nfse-workflow.service';
import { portalNfseXml } from '../domain/fiscal/__fixtures__/portal-nfse-xml';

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
/** A real Sefin answer: JSON with the error list. */
const sefinBody = JSON.stringify({
  erro: [{ codigo: 'E9999', descricao: 'Acesso negado' }],
});
const wafBody = '<html><body>Request blocked</body></html>';

const certificate = (source: 'own' | 'proxy') => ({
  certificateId: 'cert-1',
  pfxBuffer: Buffer.alloc(0),
  password: '',
  source,
  holder: { taxId: '52998224725', kind: 'cpf', name: 'Maria Procuradora' },
  eventAuthor: { cpf: '52998224725' },
});

describe('NfseWorkflowService with a procurador certificate', () => {
  const provider = { issue: jest.fn(), queryByDps: jest.fn() };
  const breaker = {
    settings: {
      breakerThreshold: 5,
      breakerCooldownMs: 300_000,
      uncertainMaxHours: 6,
    },
    assertAvailable: jest.fn(),
    recordFailure: jest.fn(),
    recordOutage: jest.fn(),
    recordSuccess: jest.fn(),
  };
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
    jest.clearAllMocks();
    fakes.companies.findById.mockResolvedValue(company);
    fakes.sequences.reserveNext.mockResolvedValue({ series: '1', number: 7 });
    fakes.profiles.findEffective.mockResolvedValue({
      taxRegime: 'LUCRO_PRESUMIDO',
      specialTaxRegime: null,
    });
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
      breaker as never,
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
  const run = (invoice: Invoice) =>
    service.process({ invoiceId: invoice.id, tenantId, companyId: company.id });
  const reconciliationJobs = () =>
    (fakes.queues.add.mock.calls as unknown[][]).filter(
      ([queue]) => queue === 'nfse-reconciliation',
    );

  it('rejects a queued note with the hint when the Sefin itself refuses the procurador (403)', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockRejectedValue(new ForbiddenError(sefinBody));
    const invoice = invoiceIn('queued');

    await run(invoice);

    const snapshot = invoice.toSnapshot();
    expect(snapshot.status).toBe('rejected');
    expect(snapshot.lastErrorCode).toBe('NFSE_PROXY_NOT_AUTHORIZED');
    expect(snapshot.lastErrorMessage).toContain('Maria Procuradora');
    expect(snapshot.lastErrorMessage).toContain('Empresa Teste');
    expect(snapshot.lastErrorMessage).toContain('Portal da Receita');
    expect(snapshot.lastErrorMessage).not.toContain(company.taxId);
    expect(fakes.lifecycle.transition).toHaveBeenCalledWith(
      invoice,
      expect.objectContaining({ toStatus: 'rejected' }),
    );
    expect(fakes.companyRepo.recordProxyStatus).toHaveBeenCalledWith(
      company.id,
      tenantId,
      'live',
      'cert-1',
      'problem',
      snapshot.lastErrorMessage,
    );
    expect(breaker.recordOutage).not.toHaveBeenCalled();
    expect(breaker.recordFailure).not.toHaveBeenCalled();
    expect(reconciliationJobs()).toHaveLength(0);
  });

  it('rejects when the refusal comes back as a rejected result (the library reported it)', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockResolvedValue({
      success: false,
      requiresReconciliation: false,
      errorCode: 'FISCAL_REJECTED',
      errorMessage: 'Forbidden',
      refusal: {
        httpStatus: 403,
        sefinResponse: true,
        errors: [{ codigo: 'E9999', descricao: 'Acesso negado' }],
      },
    });
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.toSnapshot().lastErrorCode).toBe(
      'NFSE_PROXY_NOT_AUTHORIZED',
    );
    expect(fakes.companyRepo.recordProxyStatus).toHaveBeenCalledWith(
      company.id,
      tenantId,
      'live',
      'cert-1',
      'problem',
      expect.any(String),
    );
  });

  it('a WAF or gateway 403 is not a missing procuração: the note keeps the reconciliation path', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockRejectedValue(new ForbiddenError(wafBody));
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('reconciliation_required');
    expect(fakes.companyRepo.recordProxyStatus).not.toHaveBeenCalled();
    expect(reconciliationJobs()).toHaveLength(1);
  });

  it('a 403 whose JSON has the error as a loose string is not a missing procuração', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockRejectedValue(
      new ForbiddenError(JSON.stringify({ erro: 'Acesso negado' })),
    );
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('reconciliation_required');
    expect(fakes.companyRepo.recordProxyStatus).not.toHaveBeenCalled();
  });

  it.each([
    ['E0014', 'DPS já autorizada com este número'],
    ['E0245', 'Emitente sem autorização para este município'],
    ['E0245', 'Procuração do município não confere'],
  ])(
    'a known code (%s: %s) is never a missing procuração',
    async (codigo, descricao) => {
      fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
      provider.issue.mockResolvedValue({
        success: false,
        requiresReconciliation: false,
        errorCode: codigo === 'E0014' ? 'DPS_NUMBER_ALREADY_USED' : codigo,
        errorMessage: descricao,
        refusal: {
          httpStatus: 403,
          sefinResponse: true,
          errors: [{ codigo, descricao }],
        },
      });
      const invoice = invoiceIn('queued');

      await run(invoice);

      expect(invoice.toSnapshot().lastErrorCode).not.toBe(
        'NFSE_PROXY_NOT_AUTHORIZED',
      );
      expect(fakes.companyRepo.recordProxyStatus).not.toHaveBeenCalled();
    },
  );

  it('a bare 403 with no body is not a missing procuração either', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockRejectedValue(new ForbiddenError(undefined));
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('reconciliation_required');
    expect(fakes.companyRepo.recordProxyStatus).not.toHaveBeenCalled();
  });

  it('the same Sefin 403 with the company own certificate keeps today behaviour (reconciliation)', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('own'));
    provider.issue.mockRejectedValue(new ForbiddenError(sefinBody));
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('reconciliation_required');
    expect(fakes.companyRepo.recordProxyStatus).not.toHaveBeenCalled();
    expect(reconciliationJobs()).toHaveLength(1);
  });

  it('a note that may already be at the portal is not rejected on the spot, but the company is marked', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockRejectedValue(new ForbiddenError(sefinBody));
    const invoice = invoiceIn('reconciliation_required');

    await run(invoice);

    expect(invoice.status).toBe('reconciliation_required');
    expect(fakes.companyRepo.recordProxyStatus).toHaveBeenCalledWith(
      company.id,
      tenantId,
      'live',
      'cert-1',
      'problem',
      expect.any(String),
    );
    expect(reconciliationJobs()).toHaveLength(1);
  });

  it('an authorized note signed by a procurador marks the company ok', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockResolvedValue({
      success: true,
      requiresReconciliation: false,
      ...authorized,
    });
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('authorized');
    expect(fakes.companyRepo.recordProxyStatus).toHaveBeenCalledWith(
      company.id,
      tenantId,
      'live',
      'cert-1',
      'ok',
      undefined,
    );
  });

  it('an authorized note signed by the company own certificate writes nothing about the procuração', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('own'));
    provider.issue.mockResolvedValue({
      success: true,
      requiresReconciliation: false,
      ...authorized,
    });
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.status).toBe('authorized');
    expect(fakes.companyRepo.recordProxyStatus).not.toHaveBeenCalled();
  });

  it('a 401/403 never opens the portal breaker', () => {
    expect(isPortalOutage(new ForbiddenError(sefinBody))).toBe(false);
    expect(isPortalOutage(new ForbiddenError(wafBody))).toBe(false);
    expect(isPortalOutage(new NetworkError('ECONNRESET'))).toBe(true);
  });

  it('writes which certificate signed the note, only when it changed', async () => {
    fakes.certificates.forCompany.mockResolvedValue(certificate('proxy'));
    provider.issue.mockResolvedValue({
      success: true,
      requiresReconciliation: false,
      ...authorized,
    });
    const invoice = invoiceIn('queued');

    await run(invoice);

    expect(invoice.toSnapshot().signingCertificateId).toBe('cert-1');
    expect(fakes.invoices.saveSigningTrace).toHaveBeenCalledTimes(1);
    fakes.invoices.saveSigningTrace.mockClear();
    await (
      service as unknown as { payload: (i: Invoice) => Promise<unknown> }
    ).payload(invoice);
    expect(fakes.invoices.saveSigningTrace).not.toHaveBeenCalled();
  });
});
