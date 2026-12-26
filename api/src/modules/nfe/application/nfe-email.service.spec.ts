import { NfeDocument } from '../domain/nfe-document';
import { documentParams } from '../testing/document-fixture';
import { NfeEmailService } from './nfe-email.service';

/** An authorized, ready NF-e (the recipient e-mail is the test's choice). */
function readyDocument(email: string | null, overrides: object = {}) {
  const params = documentParams();
  const doc = NfeDocument.create({
    ...params,
    recipient: params.recipient && { ...params.recipient, email },
  });
  const snapshot = {
    ...doc.toSnapshot(),
    status: 'authorized' as const,
    documentsReadyAt: new Date(),
    ...overrides,
  };
  return NfeDocument.reconstitute(snapshot);
}

function build(
  doc: NfeDocument | null,
  origin = 'https://api.test',
  files?: { read: jest.Mock },
) {
  const links = {
    urlsFor: jest.fn().mockResolvedValue({
      page: `${origin}/d/tok`,
      pdf: `${origin}/d/tok/pdf`,
      xml: `${origin}/d/tok/xml`,
    }),
  };
  const mailer = { send: jest.fn().mockResolvedValue({ id: 'm' }) };
  const transitions = { touch: jest.fn().mockResolvedValue(undefined) };
  const webhooks = { publish: jest.fn().mockResolvedValue(undefined) };
  const service = new NfeEmailService(
    { findById: jest.fn().mockResolvedValue(doc) } as never,
    links as never,
    {
      findByIdAndTenantId: jest
        .fn()
        .mockResolvedValue({ legalName: 'Acme', tradeName: null }),
    } as never,
    transitions as never,
    webhooks as never,
    mailer,
    files as never,
  );
  return { service, links, mailer, transitions, webhooks };
}

const run = (service: NfeEmailService) => service.send('d', 't', 'test', false);

describe('NfeEmailService', () => {
  it('attaches the DANFE and the XML instead of links that only open on this machine', async () => {
    const files = {
      read: jest.fn((_id: string, _t: string, _e: string, format: string) =>
        Promise.resolve({
          body: Buffer.from(format),
          fileName: `nfe-1.${format}`,
        }),
      ),
    };
    const { service, mailer } = build(
      readyDocument('maria@example.com'),
      'http://localhost:3000',
      files,
    );
    await run(service);
    const mail = (mailer.send.mock.calls as unknown[][])[0][0] as {
      html: string;
      text: string;
      attachments?: Array<{ filename: string; contentType: string }>;
    };
    expect(mail.attachments?.map((a) => [a.filename, a.contentType])).toEqual([
      ['nfe-1.pdf', 'application/pdf'],
      ['nfe-1.xml', 'application/xml'],
    ]);
    expect(mail.html).not.toContain('localhost');
    expect(mail.text).toContain('em anexo');
  });

  it('attaches the DANFCE and the XML of a NFC-e, with its own names', async () => {
    const files = {
      read: jest.fn((_id: string, _t: string, _e: string, format: string) =>
        Promise.resolve({
          body: Buffer.from(format),
          fileName: `nfce-31.${format}`,
        }),
      ),
    };
    const { service, mailer, links } = build(
      readyDocument('maria@example.com', { model: 65 }),
      'http://localhost:3000',
      files,
    );
    await run(service);
    expect(links.urlsFor).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'nfce' }),
    );
    const mail = (mailer.send.mock.calls as unknown[][])[0][0] as {
      subject: string;
      text: string;
      attachments?: Array<{ filename: string }>;
    };
    expect(mail.subject).toContain('NFC-e');
    expect(mail.attachments?.map((a) => a.filename)).toEqual([
      'nfce-31.pdf',
      'nfce-31.xml',
    ]);
    expect(mail.text).toContain('em anexo');
  });

  it('does not send while the files cannot be read, so the job tries again', async () => {
    const files = {
      read: jest.fn().mockRejectedValue(new Error('DOCUMENTS_NOT_READY')),
    };
    const { service, mailer } = build(
      readyDocument('maria@example.com'),
      'http://localhost:3000',
      files,
    );
    await expect(run(service)).rejects.toThrow('DOCUMENTS_NOT_READY');
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('keeps the links and reads no file for a public address', async () => {
    const files = { read: jest.fn() };
    const { service, mailer } = build(
      readyDocument('maria@example.com'),
      'https://api.test',
      files,
    );
    await run(service);
    expect(files.read).not.toHaveBeenCalled();
    const mail = (mailer.send.mock.calls as unknown[][])[0][0] as {
      attachments?: unknown[];
    };
    expect(mail.attachments).toBeUndefined();
  });

  it('does nothing for an NF-e that is gone, cancelled, already e-mailed or without an address', async () => {
    const cases = [
      null,
      readyDocument('a@b.com', { status: 'cancelled' }),
      readyDocument('a@b.com', { emailStatus: 'sent' }),
      readyDocument(null),
      readyDocument('a@b.com', { documentsReadyAt: null }),
    ];
    for (const doc of cases) {
      const { service, mailer, webhooks } = build(doc);
      await run(service);
      expect(mailer.send).not.toHaveBeenCalled();
      expect(webhooks.publish).not.toHaveBeenCalled();
    }
  });

  it('sends to the recipient with the download link, no attachments, and marks it sent', async () => {
    const { service, mailer, transitions, webhooks } = build(
      readyDocument('maria@example.com'),
    );
    await run(service);
    expect(mailer.send).toHaveBeenCalledTimes(1);
    const mail = (mailer.send.mock.calls as unknown[][])[0][0] as {
      to: string[];
      html: string;
      text: string;
      attachments?: unknown[];
    };
    expect(mail.to).toEqual(['maria@example.com']);
    expect(mail.attachments).toBeUndefined();
    expect(mail.html).toContain('href="https://api.test/d/tok/pdf"');
    expect(mail.html).toContain('href="https://api.test/d/tok/xml"');
    expect(mail.text).not.toContain('Ver a nota');
    expect(transitions.touch).toHaveBeenCalledTimes(1);
    expect(webhooks.publish).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'nfe' }),
      'nfe.document.email_sent',
      expect.objectContaining({ emailStatus: 'sent' }),
    );
  });

  it('never puts the address or the XML in the webhook data', async () => {
    const { service, webhooks } = build(readyDocument('maria@example.com'));
    await run(service);
    const data = JSON.stringify(
      (webhooks.publish.mock.calls as unknown[][])[0][2],
    );
    expect(data).not.toContain('maria@example.com');
    expect(data).not.toContain('<');
  });

  it('fails with a clear error when the provider is not available in this process', async () => {
    const service = new NfeEmailService(
      {
        findById: jest.fn().mockResolvedValue(readyDocument('a@b.com')),
      } as never,
      { urlsFor: jest.fn() } as never,
      {} as never,
      { touch: jest.fn() } as never,
      { publish: jest.fn() } as never,
    );
    await expect(run(service)).rejects.toThrow('provider is not available');
  });

  describe('resend', () => {
    const again = (
      service: NfeEmailService,
      request: { emailId: string; toEmail?: string } = { emailId: 'r1' },
      lastAttempt = false,
    ) => service.resend('d', 't', 'test', request, lastAttempt);

    it('sends again even when it was sent before, to the other address, with a key of its own', async () => {
      const { service, mailer, transitions } = build(
        readyDocument('maria@example.com', { emailStatus: 'sent' }),
      );
      await again(service, { emailId: 'r1', toEmail: 'outro@example.com' });
      const mail = (mailer.send.mock.calls as unknown[][])[0][0] as {
        to: string[];
        idempotencyKey: string;
        attachments?: unknown[];
      };
      expect(mail.to).toEqual(['outro@example.com']);
      expect(mail.attachments).toBeUndefined();
      expect(mail.idempotencyKey).toMatch(/^nfe-email-.+-r1$/);
      expect(transitions.touch).toHaveBeenCalledTimes(1);
    });

    it('does nothing for a note that is not authorized or has no address at all', async () => {
      for (const doc of [
        null,
        readyDocument('a@b.com', { status: 'cancelled' }),
        readyDocument('a@b.com', { documentsReadyAt: null }),
        readyDocument(null),
      ]) {
        const { service, mailer } = build(doc);
        await again(service);
        expect(mailer.send).not.toHaveBeenCalled();
      }
    });

    it('on the last failed try says failed, but a note already delivered keeps its status', async () => {
      const failing = (doc: NfeDocument) => {
        const built = build(doc);
        built.mailer.send.mockRejectedValue(new Error('boom'));
        return built;
      };
      const first = failing(readyDocument('a@b.com'));
      await expect(again(first.service)).rejects.toThrow('boom');
      await again(first.service, { emailId: 'r1' }, true);
      expect(first.transitions.touch).toHaveBeenCalledTimes(1);
      expect(first.webhooks.publish).toHaveBeenCalledWith(
        expect.anything(),
        'nfe.document.email_failed',
        expect.anything(),
      );
      const delivered = failing(
        readyDocument('a@b.com', { emailStatus: 'sent' }),
      );
      await again(delivered.service, { emailId: 'r1' }, true);
      expect(delivered.transitions.touch).not.toHaveBeenCalled();
    });
  });
});
