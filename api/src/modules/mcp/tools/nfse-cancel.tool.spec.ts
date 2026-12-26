import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import { CANCELLATION_DESCRIPTION_MAX } from '@/modules/invoice/domain/cancellation-reason';
import { NFSE_CANCEL_TOOL, createNfseCancelHandler } from './nfse-cancel.tool';

const ctx = {
  tenantId: 'tenant-1',
  activeTenantId: 'tenant-1',
  executionEnvironment: 'test',
} as unknown as AuthContext;
const invoiceId = '09947127-2702-4f6d-9da8-cb463608d812';

const authorized = {
  toJSON: () => ({
    id: invoiceId,
    status: 'authorized',
    nfseNumber: '12',
    amount: 150,
    customerSnapshot: { name: 'Ana Souza', taxId: '52998224725' },
  }),
};

describe('nfse_cancel tool', () => {
  it('without confirm only previews the note and cancels nothing', async () => {
    const cancel = jest.fn();
    const findById = jest.fn().mockResolvedValue(authorized);
    const result = await createNfseCancelHandler({ cancel, findById })(
      { invoice_id: invoiceId, reason: 'issue_error' },
      ctx,
    );
    expect(cancel).not.toHaveBeenCalled();
    expect(findById).toHaveBeenCalledWith(invoiceId, 'tenant-1', 'test');
    expect(result).toMatchObject({
      status: 'preview',
      done: false,
      message: expect.stringContaining('Nothing was done'),
      preview: {
        type: 'nfse',
        invoice_id: invoiceId,
        number: '12',
        customer_name: 'Ana Souza',
        amount: 150,
      },
    });
  });

  it('the preview refuses a note that cannot be cancelled, as the confirmation would', async () => {
    const cancel = jest.fn();
    const rejected = {
      toJSON: () => ({ id: invoiceId, status: 'rejected', amount: 150 }),
    };
    const findById = jest.fn().mockResolvedValue(rejected);
    await expect(
      createNfseCancelHandler({ cancel, findById })(
        { invoice_id: invoiceId, reason: 'issue_error' },
        ctx,
      ),
    ).rejects.toThrow("Invoice in status 'rejected' cannot be cancelled");
    expect(cancel).not.toHaveBeenCalled();
  });

  it('delegates to InvoiceService.cancel in the caller tenant and environment', async () => {
    const cancel = jest.fn().mockResolvedValue({
      id: invoiceId,
      status: 'cancelling',
      cancelledAt: null,
    });
    const handler = createNfseCancelHandler({ cancel, findById: jest.fn() });
    await expect(
      handler(
        {
          invoice_id: invoiceId,
          reason: 'issue_error',
          description: 'Valor informado incorretamente',
          confirm: true,
        },
        ctx,
      ),
    ).resolves.toEqual({
      invoice_id: invoiceId,
      status: 'cancelling',
      cancelled_at: null,
    });
    expect(cancel).toHaveBeenCalledWith(invoiceId, 'tenant-1', 'test', {
      reason: 'issue_error',
      description: 'Valor informado incorretamente',
    });
  });

  it('describes cancelling an invoice that is still being issued', () => {
    expect(NFSE_CANCEL_TOOL.description).toContain('"processing"');
    expect(NFSE_CANCEL_TOOL.description).toContain('cancelled automatically');
    expect(NFSE_CANCEL_TOOL.description).toContain('credit is not refunded');
  });

  it('rejects an unknown reason before calling the service', async () => {
    const cancel = jest.fn();
    const handler = createNfseCancelHandler({ cancel, findById: jest.fn() });
    await expect(
      handler({ invoice_id: invoiceId, reason: 'because' }, ctx),
    ).rejects.toThrow(
      /Invalid input: reason: .*issue_error, service_not_provided, other/,
    );
    expect(cancel).not.toHaveBeenCalled();
  });

  it('advertises the shared description maxLength in the input schema', () => {
    expect(NFSE_CANCEL_TOOL.inputSchema.properties.description.maxLength).toBe(
      CANCELLATION_DESCRIPTION_MAX,
    );
  });
});
