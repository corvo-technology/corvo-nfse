import { VALID_CNPJ } from '@/shared/fiscal/fixtures';
import { Invoice } from '../domain/invoice';
import { cancellationReason } from '../domain/cancellation-reason';
import { ForbiddenError } from 'open-nfse';
import { NfseCancellationService } from './nfse-cancellation.service';

const tenantId = '11111111-1111-4111-8111-111111111111';

function cancelling(environment: 'test' | 'live' = 'test'): Invoice {
  const created = Invoice.create(
    {
      companyId: 'company-1',
      environment,
      customer: { taxId: VALID_CNPJ, name: 'Cliente' },
      service: {
        description: 'Serviço',
        code: '010101',
        municipalityCode: '3550308',
      },
      amount: 100,
      competenceDate: new Date('2026-10-14'),
    },
    tenantId,
  );
  const invoice = Invoice.reconstitute({
    ...created.toSnapshot(),
    status: 'authorized',
    authorizedAt: new Date(),
    accessKey: '9'.repeat(50),
  });
  invoice.requestCancellation(
    cancellationReason('issue_error', 'Valor informado incorretamente'),
  );
  return invoice;
}

function build(
  invoice: Invoice | null,
  result: unknown,
  simulated = false,
  companyRepo?: { recordProxyStatus: jest.Mock },
) {
  const provider = { cancel: jest.fn().mockResolvedValue(result) };
  const lifecycle = { transition: jest.fn() };
  const webhooks = { publish: jest.fn() };
  const certificates = {
    forCompany: jest.fn().mockResolvedValue({
      pfxBuffer: Buffer.from('pfx'),
      password: 'pw',
      eventAuthor: { cnpj: '11222333000181' },
    }),
  };
  const service = new NfseCancellationService(
    {
      findByIdAndTenantId: jest.fn().mockResolvedValue(invoice),
      saveSigningTrace: jest.fn(),
    } as never,
    {
      findById: jest.fn().mockResolvedValue({
        id: 'company-1',
        taxId: '11222333000181',
        legalName: 'Empresa Teste',
      }),
    } as never,
    certificates as never,
    {
      resolve: jest.fn().mockReturnValue(provider),
      isSimulated: jest.fn().mockReturnValue(simulated),
    } as never,
    lifecycle as never,
    webhooks as never,
    companyRepo as never,
  );
  return { service, provider, lifecycle, webhooks, certificates };
}

const job = (invoice: Invoice) => ({ invoiceId: invoice.id, tenantId });

describe('NfseCancellationService', () => {
  it('confirms the cancellation and notifies when the Sefin accepts it', async () => {
    const invoice = cancelling();
    const ctx = build(invoice, { status: 'cancelled' });
    await ctx.service.process(job(invoice));
    expect(ctx.provider.cancel).toHaveBeenCalledWith(
      expect.objectContaining({
        accessKey: '9'.repeat(50),
        eventAuthor: { cnpj: '11222333000181' },
        reason: 'issue_error',
        description: 'Valor informado incorretamente',
        environment: 'test',
      }),
    );
    expect(invoice.status).toBe('cancelled');
    expect(ctx.lifecycle.transition).toHaveBeenCalledTimes(1);
    expect(ctx.webhooks.publish).toHaveBeenCalledWith(
      invoice,
      'nfse.invoice.cancelled',
      { reason: 'issue_error' },
    );
  });

  it('restores authorized with the error when the Sefin rejects it', async () => {
    const invoice = cancelling();
    const ctx = build(invoice, {
      status: 'rejected',
      errorCode: 'E0840',
      errorMessage: 'Prazo expirado',
    });
    await ctx.service.process(job(invoice));
    expect(invoice.status).toBe('authorized');
    expect(ctx.webhooks.publish).toHaveBeenCalledWith(
      invoice,
      'nfse.invoice.cancellation_rejected',
      { errorCode: 'E0840', errorMessage: 'Prazo expirado' },
    );
  });

  it('throws so BullMQ retries when the result is still pending', async () => {
    const invoice = cancelling();
    const ctx = build(invoice, { status: 'pending', errorMessage: 'timeout' });
    await expect(ctx.service.process(job(invoice))).rejects.toThrow('timeout');
    expect(invoice.status).toBe('cancelling');
    expect(ctx.lifecycle.transition).not.toHaveBeenCalled();
  });

  // Characterization of the accepted risk in spec section 11 ("lost response after
  // the Sefin accepted"): if persisting the cancellation fails after the Sefin
  // accepted it, the job rejects and BullMQ retries, re-sending the cancellation
  // event. This is accepted and must be validated in the sandbox.
  it('rejects without notifying when the transition fails after the Sefin accepted', async () => {
    const invoice = cancelling();
    const ctx = build(invoice, { status: 'cancelled' });
    ctx.lifecycle.transition.mockRejectedValue(new Error('db down'));
    await expect(ctx.service.process(job(invoice))).rejects.toThrow('db down');
    expect(ctx.webhooks.publish).not.toHaveBeenCalled();
  });

  it('decrypts the company certificate in live', async () => {
    const invoice = cancelling('live');
    const ctx = build(invoice, { status: 'cancelled' });
    await ctx.service.process(job(invoice));
    expect(ctx.certificates.forCompany).toHaveBeenCalledWith(
      'company-1',
      tenantId,
      'live',
      'nfse.cancel',
    );
    expect(ctx.provider.cancel).toHaveBeenCalledWith(
      expect.objectContaining({ p12Password: 'pw' }),
    );
  });

  it('signs the cancellation of a test invoice with the company certificate too (it lives in the Produção Restrita)', async () => {
    const invoice = cancelling('test');
    const ctx = build(invoice, { status: 'cancelled' });
    await ctx.service.process(job(invoice));
    expect(ctx.certificates.forCompany).toHaveBeenCalledWith(
      'company-1',
      tenantId,
      'test',
      'nfse.cancel',
    );
  });

  it('cancels a simulated test invoice without any certificate, authored by the company', async () => {
    const invoice = cancelling('test');
    const ctx = build(invoice, { status: 'cancelled' }, true);
    await ctx.service.process(job(invoice));
    expect(ctx.certificates.forCompany).not.toHaveBeenCalled();
    expect(ctx.provider.cancel).toHaveBeenCalledWith(
      expect.objectContaining({ eventAuthor: { cnpj: '11222333000181' } }),
    );
  });

  it('passes the event author the resolver chose to the provider', async () => {
    const invoice = cancelling('live');
    const ctx = build(invoice, { status: 'cancelled' });
    ctx.certificates.forCompany.mockResolvedValue({
      pfxBuffer: Buffer.from('pfx'),
      password: 'pw',
      eventAuthor: { cpf: '52998224725' },
    });
    await ctx.service.process(job(invoice));
    expect(ctx.provider.cancel).toHaveBeenCalledWith(
      expect.objectContaining({ eventAuthor: { cpf: '52998224725' } }),
    );
  });

  it('gives the invoice back as authorized with the error and notifies when attempts run out', async () => {
    const invoice = cancelling();
    const ctx = build(invoice, { status: 'cancelled' });
    await ctx.service.handleExhausted(job(invoice), new Error('timeout'));
    expect(invoice.status).toBe('authorized');
    expect(invoice.toSnapshot().lastErrorCode).toBe(
      'CANCELLATION_PROCESSING_FAILED',
    );
    expect(ctx.lifecycle.transition).toHaveBeenCalledTimes(1);
    expect(ctx.webhooks.publish).toHaveBeenCalledWith(
      invoice,
      'nfse.invoice.cancellation_rejected',
      expect.objectContaining({ errorCode: 'CANCELLATION_PROCESSING_FAILED' }),
    );
  });

  it('ignores exhaustion for an invoice that is no longer cancelling', async () => {
    const invoice = cancelling();
    invoice.confirmCancellation();
    const ctx = build(invoice, { status: 'cancelled' });
    await ctx.service.handleExhausted(job(invoice), new Error('timeout'));
    expect(ctx.lifecycle.transition).not.toHaveBeenCalled();
    expect(ctx.webhooks.publish).not.toHaveBeenCalled();
  });

  it('does nothing for an invoice that is no longer cancelling', async () => {
    const invoice = cancelling();
    invoice.confirmCancellation();
    const ctx = build(invoice, { status: 'cancelled' });
    await ctx.service.process(job(invoice));
    expect(ctx.provider.cancel).not.toHaveBeenCalled();
  });

  describe('with a procurador certificate', () => {
    const proxyCertificate = {
      pfxBuffer: Buffer.from('pfx'),
      password: 'pw',
      source: 'proxy',
      certificateId: 'cert-1',
      holder: { taxId: '52998224725', kind: 'cpf', name: 'Maria Procuradora' },
      eventAuthor: { cpf: '52998224725' },
    };
    const sefinBody = JSON.stringify({
      erro: [{ codigo: 'E9999', descricao: 'Acesso negado' }],
    });
    const setup = (result: unknown = { status: 'cancelled' }) => {
      const invoice = cancelling('live');
      const repo = {
        recordProxyStatus: jest.fn().mockResolvedValue(undefined),
      };
      const ctx = build(invoice, result, false, repo);
      ctx.certificates.forCompany.mockResolvedValue(proxyCertificate);
      return { invoice, repo, ...ctx };
    };

    it('marks the company ok when the Sefin accepts the cancellation', async () => {
      const { invoice, repo, service } = setup();
      await service.process(job(invoice));
      expect(repo.recordProxyStatus).toHaveBeenCalledWith(
        'company-1',
        tenantId,
        'live',
        'cert-1',
        'ok',
        undefined,
      );
    });

    it('refuses the cancellation with the hint when the Sefin says there is no procuração', async () => {
      const { invoice, repo, service, provider, webhooks } = setup();
      provider.cancel.mockRejectedValue(new ForbiddenError(sefinBody));
      await service.process(job(invoice));
      expect(invoice.status).toBe('authorized');
      expect(invoice.toSnapshot().lastErrorCode).toBe(
        'NFSE_PROXY_NOT_AUTHORIZED',
      );
      expect(repo.recordProxyStatus).toHaveBeenCalledWith(
        'company-1',
        tenantId,
        'live',
        'cert-1',
        'problem',
        expect.stringContaining('Maria Procuradora'),
      );
      expect(webhooks.publish).toHaveBeenCalledWith(
        invoice,
        'nfse.invoice.cancellation_rejected',
        expect.objectContaining({ errorCode: 'NFSE_PROXY_NOT_AUTHORIZED' }),
      );
    });

    it('records which certificate signed the cancellation', async () => {
      const { invoice, service, certificates } = setup();
      const invoices = { saveSigningTrace: jest.fn() };
      certificates.forCompany.mockResolvedValue({
        ...proxyCertificate,
        certificateId: 'cert-9',
      });
      (service as unknown as { invoices: unknown }).invoices = {
        findByIdAndTenantId: jest.fn().mockResolvedValue(invoice),
        ...invoices,
      };
      await service.process(job(invoice));
      expect(invoice.toSnapshot().cancellationCertificateId).toBe('cert-9');
      expect(invoices.saveSigningTrace).toHaveBeenCalledTimes(1);
    });

    it('a WAF 403 is not a missing procuração: the job fails and retries', async () => {
      const { invoice, repo, service, provider } = setup();
      provider.cancel.mockRejectedValue(
        new ForbiddenError('<html>blocked</html>'),
      );
      await expect(service.process(job(invoice))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      expect(repo.recordProxyStatus).not.toHaveBeenCalled();
      expect(invoice.status).toBe('cancelling');
    });

    it('the same 403 with the company own certificate keeps failing the job', async () => {
      const { invoice, repo, service, provider, certificates } = setup();
      certificates.forCompany.mockResolvedValue({
        ...proxyCertificate,
        source: 'own',
      });
      provider.cancel.mockRejectedValue(new ForbiddenError(sefinBody));
      await expect(service.process(job(invoice))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      expect(repo.recordProxyStatus).not.toHaveBeenCalled();
    });
  });
});
