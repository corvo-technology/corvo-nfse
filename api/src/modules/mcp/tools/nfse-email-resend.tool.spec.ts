import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import {
  createNfseEmailResendHandler,
  nfseEmailResendNeedsConfirmation,
} from './nfse-email-resend.tool';

const ctx = {
  activeTenantId: 'tenant-1',
  executionEnvironment: 'test',
} as unknown as AuthContext;
const invoiceId = '09947127-2702-4f6d-9da8-cb463608d812';

describe('nfse_email_resend tool', () => {
  const requestEmail = jest.fn();
  const findById = jest.fn();
  beforeEach(() => {
    jest.resetAllMocks();
    requestEmail.mockResolvedValue({ emailId: 'mail-1', status: 'queued' });
  });

  it('requests the email in the caller tenant, with an optional destination', async () => {
    await expect(
      createNfseEmailResendHandler({ requestEmail, findById })(
        { invoice_id: invoiceId, email: ' dest@x.com ' },
        ctx,
      ),
    ).resolves.toEqual({
      invoice_id: invoiceId,
      email_id: 'mail-1',
      status: 'queued',
    });
    expect(requestEmail).toHaveBeenCalledWith(
      invoiceId,
      'tenant-1',
      undefined,
      'test',
      'dest@x.com',
    );
  });

  it('rejects an invalid email or id before sending', async () => {
    const handler = createNfseEmailResendHandler({ requestEmail, findById });
    await expect(
      handler({ invoice_id: invoiceId, email: 'nope' }, ctx),
    ).rejects.toThrow(/email/);
    await expect(handler({ invoice_id: 'abc' }, ctx)).rejects.toThrow(
      /invoice_id/,
    );
    expect(requestEmail).not.toHaveBeenCalled();
  });

  it('passes through the service error for a missing invoice', async () => {
    requestEmail.mockRejectedValue(new Error('Invoice not found'));
    await expect(
      createNfseEmailResendHandler({ requestEmail, findById })(
        { invoice_id: invoiceId },
        ctx,
      ),
    ).rejects.toThrow('Invoice not found');
  });

  it('in live, previews only an address other than the one on the note', async () => {
    findById.mockResolvedValue({
      customerSnapshot: { email: 'ana@example.com' },
      toJSON: () => ({ id: invoiceId, status: 'authorized' }),
    });
    const live = {
      ...ctx,
      executionEnvironment: 'live',
    } as unknown as AuthContext;
    const needs = nfseEmailResendNeedsConfirmation({ findById });
    await expect(
      needs({ invoice_id: invoiceId, email: 'ANA@example.com ' }, live),
    ).resolves.toBe(false);
    await expect(needs({ invoice_id: invoiceId }, live)).resolves.toBe(false);
    await expect(
      needs({ invoice_id: invoiceId, email: 'other@example.com' }, live),
    ).resolves.toBe(true);

    await expect(
      createNfseEmailResendHandler({ requestEmail, findById })(
        { invoice_id: invoiceId, email: 'other@example.com' },
        live,
      ),
    ).resolves.toMatchObject({
      status: 'preview',
      preview: {
        email_on_note: 'ana@example.com',
        send_to: 'other@example.com',
      },
    });
    expect(requestEmail).not.toHaveBeenCalled();
  });
});
