import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import {
  PermanentEmailError,
  type EmailProvider,
} from '@/infra/external/email/email-provider';
import type { LifecycleEmailsService } from '@/modules/lifecycle-emails/lifecycle-emails.service';
import { WebhookOutboxService } from '@/modules/webhooks-config/application/webhook-outbox.service';
import { IWebhookConfigRepository } from '@/modules/webhooks-config/domain/webhook-config.repository';
import { EmailProcessor, maskEmail } from './email.processor';
import type { EmailJobData } from './email-job.types';

describe('EmailProcessor', () => {
  const mockProvider = {
    send: jest.fn().mockResolvedValue({ id: 'email_123' }),
  } as unknown as jest.Mocked<EmailProvider>;

  const mockOutbox = {
    enqueue: jest.fn().mockResolvedValue(undefined),
    publishToPayer: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<WebhookOutboxService>;

  const mockConfigRepo = {
    findByTenantIdAndEvent: jest.fn(),
  } as unknown as jest.Mocked<IWebhookConfigRepository>;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const mockLifecycle = {
    releaseWeeklySummary: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<LifecycleEmailsService>;

  const processor = new EmailProcessor(
    mockProvider,
    mockOutbox,
    mockConfigRepo,
    mockLifecycle,
  );

  describe('final failure', () => {
    const ref = {
      tenantId: 'tenant_1',
      kind: 'weekly-summary' as const,
      period: '2026-11-27',
      markerToken: 'token',
    };
    const notice = (over: Record<string, unknown> = {}) =>
      ({
        data: {
          emailId: 'notice_1',
          to: 'user@example.com',
          kind: 'notice',
          email: { subject: 'Assunto', html: '<p></p>', text: '' },
          weeklySummary: ref,
        },
        attemptsMade: 3,
        finishedOn: 1,
        ...over,
      }) as unknown as Job<EmailJobData>;

    it('is wired to the worker "failed" event', () => {
      expect(
        Reflect.getMetadata(
          'bullmq:worker_events_metadata',
          Object.getOwnPropertyDescriptor(EmailProcessor.prototype, 'failed')!
            .value as object,
        ),
      ).toEqual({ eventName: 'failed' });
    });

    it('frees the weekly summary and logs one error with the address masked', async () => {
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      await processor.failed(
        notice(),
        new Error('refused recipient user@example.com'),
      );
      expect(mockLifecycle.releaseWeeklySummary).toHaveBeenCalledWith(
        ref,
        'user@example.com',
      );
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'weekly-summary',
          to: 'u***@example.com',
          reason: 'refused recipient u***@example.com',
        }),
      );
      log.mockRestore();
    });

    it('does nothing while another attempt is coming', async () => {
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      await processor.failed(
        notice({ attemptsMade: 1, finishedOn: undefined }),
        new Error('API error'),
      );
      expect(mockLifecycle.releaseWeeklySummary).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('frees nothing on success or for other notices', async () => {
      mockProvider.send.mockResolvedValue({ id: 'email_1' });
      await processor.process(notice());
      const other = notice();
      delete (other.data as { weeklySummary?: unknown }).weeklySummary;
      await processor.failed(other, new Error('API error'));
      expect(mockLifecycle.releaseWeeklySummary).not.toHaveBeenCalled();
      expect(mockOutbox.enqueue).not.toHaveBeenCalled();
    });

    it('stops retrying only a weekly summary the provider refused', async () => {
      const refused = new PermanentEmailError('bad address');
      mockProvider.send.mockRejectedValueOnce(refused);
      await expect(processor.process(notice())).rejects.toBeInstanceOf(
        UnrecoverableError,
      );
      const other = notice();
      delete (other.data as { weeklySummary?: unknown }).weeklySummary;
      mockProvider.send.mockRejectedValueOnce(refused);
      await expect(processor.process(other)).rejects.toBe(refused);
    });
  });

  describe('invoice failure → webhook outbox', () => {
    it('enqueues webhook when invoice fails after retries', async () => {
      mockProvider.send.mockRejectedValue(new Error('API error'));
      mockConfigRepo.findByTenantIdAndEvent.mockResolvedValueOnce([
        {
          id: 'cfg_1',
          tenantId: 'tenant_1',
          events: ['email.failed'],
          active: true,
          url: 'https://example.com/webhook',
          secret: 'secret',
          environment: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);

      const job = {
        data: {
          emailId: 'inv_001',
          to: 'client@example.com',
          subject: 'Nota Fiscal',
          html: '<p>Nota</p>',
          kind: 'invoice',
          customerName: 'João',
          customerTaxId: '12345678909',
          serviceDescription: 'Dev',
          amount: '250.00',
          nfseNumber: 1234,
          accessKey: 'key123',
          tenantId: 'tenant_1',
          apiKeyEnvironment: 'live',
        },
        attemptsMade: 3,
        finishedOn: 1,
        id: 'job_1',
      } as Job<EmailJobData>;

      await processor.failed(job, new Error('API error'));

      expect(mockOutbox.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'tenant_1',
          eventType: 'email.failed',
        }),
      );
    });
  });

  describe('rendered email jobs', () => {
    it('sends the html and plain text it was given', async () => {
      mockProvider.send.mockResolvedValue({ id: 'email_1' });
      const job = {
        data: {
          emailId: 'welcome_001',
          to: 'user@example.com',
          kind: 'welcome',
          email: { subject: 'Assunto', html: '<p>Corpo</p>', text: 'Corpo' },
        },
        id: 'job_3',
      } as unknown as Job<EmailJobData>;

      await processor.process(job);

      expect(mockProvider.send).toHaveBeenCalledWith({
        to: ['user@example.com'],
        subject: 'Assunto',
        html: '<p>Corpo</p>',
        text: 'Corpo',
      });
    });

    it('passes the sender, reply-to and headers a notice asks for', async () => {
      mockProvider.send.mockResolvedValue({ id: 'email_2' });
      const job = {
        data: {
          emailId: 'notice_001',
          to: 'user@example.com',
          kind: 'notice',
          email: {
            subject: 'Assunto',
            html: '<p>Corpo</p>',
            text: 'Corpo',
            from: 'Ana <ana@example.com>',
            replyTo: 'pedro@corvo.tech',
            headers: { 'List-Unsubscribe': '<https://x.test/u>' },
          },
        },
        id: 'job_4',
      } as unknown as Job<EmailJobData>;

      await processor.process(job);

      expect(mockProvider.send).toHaveBeenCalledWith({
        to: ['user@example.com'],
        subject: 'Assunto',
        html: '<p>Corpo</p>',
        text: 'Corpo',
        from: 'Ana <ana@example.com>',
        replyTo: 'pedro@corvo.tech',
        headers: { 'List-Unsubscribe': '<https://x.test/u>' },
      });
    });
  });

  describe('otp failure → silent discard', () => {
    it('does NOT enqueue webhook for otp failure', async () => {
      mockProvider.send.mockRejectedValue(new Error('API error'));
      mockConfigRepo.findByTenantIdAndEvent.mockResolvedValueOnce([]);

      const job = {
        data: {
          emailId: 'otp_001',
          to: 'user@example.com',
          email: { subject: 'Código', html: '<p>123456</p>', text: '123456' },
          kind: 'otp',
          code: '123456',
          expiresInMinutes: 5,
          productKey: 'corvo',
        },
        attemptsMade: 3,
        finishedOn: 1,
        id: 'job_2',
      } as unknown as Job<EmailJobData>;

      await processor.failed(job, new Error('API error'));

      expect(mockOutbox.enqueue).not.toHaveBeenCalled();
    });
  });
});

describe('maskEmail', () => {
  it('keeps only the first letter and the domain', () => {
    expect(maskEmail('fulana@gmail.com')).toBe('f***@gmail.com');
    expect(maskEmail('sem-arroba')).toBe('***');
  });
});
