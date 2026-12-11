import { NfseCancellationProcessor } from './nfse-cancellation.processor';

describe('NfseCancellationProcessor exhaustion', () => {
  const data = { invoiceId: 'invoice', tenantId: 'tenant' };
  it('releases the invoice only after the last attempt', async () => {
    const cancellation = { handleExhausted: jest.fn() };
    const processor = new NfseCancellationProcessor(
      {} as any,
      cancellation as any,
    );
    const error = new Error('down');
    await processor.onFailed(
      { data, attemptsMade: 3, opts: { attempts: 8 } } as any,
      error,
    );
    expect(cancellation.handleExhausted).not.toHaveBeenCalled();
    await processor.onFailed(
      { data, attemptsMade: 8, opts: { attempts: 8 } } as any,
      error,
    );
    expect(cancellation.handleExhausted).toHaveBeenCalledWith(data, error);
  });
});
