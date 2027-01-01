import {
  ForbiddenError,
  NfseClient,
  NotFoundError,
  ReceitaRejectionError,
  type PendingEmission,
  type PendingEvent,
  type RetryStore,
} from 'open-nfse';
import { OpenNfseProvider } from './open-nfse.provider';
import type { IIssuePayload } from './nfse-fiscal-provider';

const ID_DPS = 'DPS353470826146948700014000001000000000001767';

const payload = {
  invoiceId: 'inv-1',
  tenantId: '11111111-1111-4111-8111-111111111111',
  number: 1767,
  issuedAt: new Date('2026-12-01T10:00:00-03:00'),
  environment: 'live',
  pfxBuffer: Buffer.from('pfx'),
  p12Password: 'secret',
} as IIssuePayload;

const pending = {
  kind: 'emission',
  id: `emission:${ID_DPS}`,
  idDps: ID_DPS,
  xmlAssinado: '<DPS versao="1.01"/>',
  attempts: 1,
} as PendingEmission;

describe('OpenNfseProvider.issue: a failed_permanent answer to the DPS send', () => {
  afterEach(() => jest.restoreAllMocks());

  function issueWith(error: Error) {
    const provider = new OpenNfseProvider(
      {} as never,
      { get: () => undefined } as never,
    );
    const store: RetryStore = {
      save: jest.fn(),
      list: jest.fn(() => Promise.resolve([pending as PendingEvent])),
      delete: jest.fn(),
    };
    jest.spyOn(provider as never, 'store').mockReturnValue(store as never);
    // The lookup by the DPS Id says the note does not exist, so the DPS is sent again.
    jest
      .spyOn(NfseClient.prototype, 'fetchDpsStatus')
      .mockRejectedValue(new NotFoundError('nada'));
    jest
      .spyOn(NfseClient.prototype as never, 'replayPendingEvents')
      .mockResolvedValue([
        { status: 'failed_permanent', pending, error },
      ] as never);
    return provider.issue(payload);
  }

  it('a 403 with no body is uncertain, not a rejection', async () => {
    const result = await issueWith(new ForbiddenError(undefined));
    expect(result.success).toBe(false);
    expect(result.requiresReconciliation).toBe(true);
    expect(result.errorCode).toBeUndefined();
    expect(result.refusal).toBeUndefined();
  });

  it('a 403 with a WAF/gateway HTML page is uncertain', async () => {
    const result = await issueWith(
      new ForbiddenError('<html><body>Request blocked</body></html>'),
    );
    expect(result.requiresReconciliation).toBe(true);
    expect(result.errorCode).toBeUndefined();
  });

  it('a 403 with loose JSON (not the Sefin shape) is uncertain', async () => {
    const result = await issueWith(
      new ForbiddenError(JSON.stringify({ erro: 'Acesso negado' })),
    );
    expect(result.requiresReconciliation).toBe(true);
    expect(result.errorCode).toBeUndefined();
  });

  it('a 403 with a Sefin body stays a definitive rejection', async () => {
    const result = await issueWith(
      new ForbiddenError(
        JSON.stringify({
          erros: [{ codigo: 'E9999', descricao: 'Acesso negado' }],
        }),
      ),
    );
    expect(result.success).toBe(false);
    expect(result.requiresReconciliation).toBe(false);
    expect(result.errorCode).toBe('FISCAL_REJECTED');
    expect(result.refusal).toEqual({
      httpStatus: 403,
      sefinResponse: true,
      errors: [{ codigo: 'E9999', descricao: 'Acesso negado' }],
    });
  });

  it('a Receita rejection with a code stays a definitive rejection', async () => {
    const result = await issueWith(
      new ReceitaRejectionError([
        { codigo: 'E0312', descricao: 'Dado inválido' },
      ] as never),
    );
    expect(result.requiresReconciliation).toBe(false);
    expect(result.errorCode).toBe('FISCAL_REJECTED');
    expect(result.refusal?.sefinResponse).toBe(true);
  });
});
