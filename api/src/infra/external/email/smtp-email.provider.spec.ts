import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import { PermanentEmailError } from './email-provider';
import { SmtpEmailProvider } from './smtp-email.provider';

jest.mock('nodemailer');

describe('SmtpEmailProvider', () => {
  const sendMail = jest.fn();
  const message = {
    to: ['recipient@example.test'],
    subject: 'Your document',
    html: '<p>Document</p>',
  };

  function provider(url: string) {
    return new SmtpEmailProvider(
      new ConfigService({
        SMTP_URL: url,
        EMAIL_FROM: 'Corvo <sender@example.test>',
      }),
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createTransport).mockReturnValue({
      sendMail,
    } as unknown as ReturnType<typeof createTransport>);
    sendMail.mockResolvedValue({ messageId: '<message@example.test>' });
  });

  it('requires STARTTLS and decodes credentials for SMTP', () => {
    provider('smtp://mailer%40example.test:p%40ss@smtp.example.test');
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.example.test',
        port: 587,
        secure: false,
        requireTLS: true,
        auth: { user: 'mailer@example.test', pass: 'p@ss' },
      }),
    );
  });

  it('uses implicit TLS for smtps and supports an unauthenticated relay', () => {
    provider('smtps://smtp.example.test');
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.example.test',
        port: 465,
        secure: true,
      }),
    );
    expect(jest.mocked(createTransport).mock.calls[0]?.[0]).not.toHaveProperty(
      'auth',
    );
  });

  it('preserves the sender, headers and attachment bytes', async () => {
    const sender = provider('smtp://smtp.example.test:2525');
    await expect(
      sender.send({
        ...message,
        fromName: 'Example Company',
        text: 'Document',
        replyTo: 'reply@example.test',
        headers: { 'List-Unsubscribe': '<https://example.test/leave>' },
        attachments: [
          {
            filename: 'invoice.xml',
            content: 'PHhtbC8+',
            contentType: 'application/xml',
          },
        ],
      }),
    ).resolves.toEqual({ id: '<message@example.test>' });
    expect(sendMail).toHaveBeenCalledWith({
      ...message,
      from: 'Example Company <sender@example.test>',
      text: 'Document',
      replyTo: 'reply@example.test',
      headers: { 'List-Unsubscribe': '<https://example.test/leave>' },
      attachments: [
        {
          filename: 'invoice.xml',
          content: Buffer.from('<xml/>'),
          contentType: 'application/xml',
        },
      ],
    });
  });

  it('marks terminal recipient failures without exposing the SMTP reply', async () => {
    const sender = provider('smtps://smtp.example.test');
    sendMail.mockRejectedValueOnce({
      responseCode: 550,
      command: 'RCPT TO',
      response: '550 recipient@example.test refused',
    });

    await expect(sender.send(message)).rejects.toEqual(
      new PermanentEmailError('SMTP rejected the message (550)'),
    );
  });

  it.each([
    { responseCode: 451, command: 'DATA' },
    { responseCode: 535, command: 'AUTH PLAIN' },
  ])(
    'leaves temporary or transport failures eligible for retry (%j)',
    async (error) => {
      const sender = provider('smtps://smtp.example.test');
      sendMail.mockRejectedValueOnce(error);
      await expect(sender.send(message)).rejects.not.toBeInstanceOf(
        PermanentEmailError,
      );
    },
  );
});
