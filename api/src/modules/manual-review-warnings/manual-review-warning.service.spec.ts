import type { ConfigService } from '@nestjs/config';
import type { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import type { TenantRecipientsService } from '@/modules/credits-alerts/tenant-recipients.service';
import type { EmailService } from '@/modules/email/application/email.service';
import type {
  DueWarning,
  ManualReviewWarningRepository,
} from './infra/manual-review-warning.repository';
import { ManualReviewWarningService } from './manual-review-warning.service';

describe('ManualReviewWarningService', () => {
  const now = new Date('2026-11-28T13:00:00Z');
  const due = jest.fn();
  const claim = jest.fn();
  const release = jest.fn();
  const adminEmailsFor = jest.fn();
  const enqueueNotice = jest.fn();
  const settings: Record<string, unknown> = {};

  const warning = (
    id: string,
    stage: 1 | 2,
    type: 'nfse' | 'nfe' | 'nfce' = 'nfe',
  ): DueWarning => ({
    documentType: type,
    documentId: id,
    stage,
    enteredAt: new Date('2026-11-20T00:00:00Z'),
    number: '42',
    reason: 'A SEFAZ não confirmou a nota',
  });

  const build = () =>
    new ManualReviewWarningService(
      {
        visit: async (_k: string, work: (t: string) => Promise<void>) => {
          await work('tenant-1');
        },
      } as unknown as TenantWorkDiscovery,
      { due, claim, release } as unknown as ManualReviewWarningRepository,
      { adminEmailsFor } as unknown as TenantRecipientsService,
      { enqueueNotice } as unknown as EmailService,
      { get: (k: string) => settings[k] } as unknown as ConfigService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    for (const k of Object.keys(settings)) delete settings[k];
    settings.OPS_ALERT_EMAILS = 'Ops@corvo.tech, ops2@corvo.tech';
    settings.APP_URL = 'https://app.example.com/app';
    claim.mockResolvedValue(true);
    adminEmailsFor.mockResolvedValue(['admin@empresa.com']);
    enqueueNotice.mockResolvedValue(undefined);
  });

  const sentTo = () =>
    (
      enqueueNotice.mock.calls as [string, { subject: string; text: string }][]
    ).map(([to, mail]) => [to, mail.subject]);

  it('warns the admins and the ops team once, in pt-BR, with a link to the note', async () => {
    due.mockResolvedValue([warning('doc-1', 1)]);

    const summary = await build().run(now);

    expect(summary).toEqual({ tenants: 1, warned: 1 });
    expect(sentTo()).toEqual([
      ['admin@empresa.com', 'Uma nota está em revisão manual'],
      ['ops@corvo.tech', '[Corvo] Notas em revisão manual há dias (1)'],
      ['ops2@corvo.tech', '[Corvo] Notas em revisão manual há dias (1)'],
    ]);
    const adminText = (
      enqueueNotice.mock.calls[0] as [string, { text: string }]
    )[1].text;
    expect(adminText).toContain('NF-e 42');
    expect(adminText).toContain('https://app.example.com/app/invoices/doc-1');
    expect(adminText).toContain('Tentar de novo');
    expect(adminText).toContain('Descartar');
    expect(adminText).not.toContain('passam de 25 dias');
  });

  it('the second warning says the automatic look is about to stop', async () => {
    due.mockResolvedValue([warning('doc-1', 2, 'nfse')]);
    await build().run(now);
    const text = (enqueueNotice.mock.calls[0] as [string, { text: string }])[1]
      .text;
    expect(text).toContain('NFS-e 42');
    expect(text).toContain('passam de 25 dias');
  });

  it('a note already warned (the claim is taken) sends nothing: a re-run is silent', async () => {
    due.mockResolvedValue([warning('doc-1', 1)]);
    claim.mockResolvedValue(false);
    const summary = await build().run(now);
    expect(summary.warned).toBe(0);
    expect(enqueueNotice).not.toHaveBeenCalled();
  });

  it('one e-mail per stage lists the notes of the workspace, with a cap and a count of the rest', async () => {
    due.mockResolvedValue(
      Array.from({ length: 12 }, (_, i) => warning(`doc-${i}`, 1)),
    );
    await build().run(now);
    const admin = enqueueNotice.mock.calls.filter(
      (c: unknown[]) => c[0] === 'admin@empresa.com',
    );
    expect(admin).toHaveLength(1);
    expect(
      (admin[0] as [string, { subject: string; text: string }])[1],
    ).toMatchObject({
      subject: '12 notas estão em revisão manual',
    });
    expect((admin[0] as [string, { text: string }])[1].text).toContain(
      'E mais 2',
    );
  });

  it('gives the claims back when the admins e-mail cannot be queued, so the next run tries again', async () => {
    due.mockResolvedValue([warning('doc-1', 1)]);
    enqueueNotice.mockRejectedValueOnce(new Error('queue down'));
    const summary = await build().run(now);
    expect(release).toHaveBeenCalledTimes(1);
    expect(summary.warned).toBe(0);
    // The ops team is not told about a warning the admins did not get.
    expect(enqueueNotice).toHaveBeenCalledTimes(1);
  });

  it('a failing ops e-mail never undoes the admins warning', async () => {
    due.mockResolvedValue([warning('doc-1', 1)]);
    enqueueNotice
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new Error('ops down'));
    const summary = await build().run(now);
    expect(summary.warned).toBe(1);
    expect(release).not.toHaveBeenCalled();
  });

  it('without ops addresses only the admins are e-mailed; without admins only the ops team', async () => {
    due.mockResolvedValue([warning('doc-1', 1)]);
    settings.OPS_ALERT_EMAILS = '';
    await build().run(now);
    expect(sentTo()).toEqual([
      ['admin@empresa.com', 'Uma nota está em revisão manual'],
    ]);
    enqueueNotice.mockClear();
    settings.OPS_ALERT_EMAILS = 'ops@corvo.tech';
    adminEmailsFor.mockResolvedValue([]);
    await build().run(now);
    expect(sentTo()).toEqual([
      ['ops@corvo.tech', '[Corvo] Notas em revisão manual há dias (1)'],
    ]);
  });

  it('asks for notes at 3 days and at 25 days (30 minus 5) by default, and respects the settings', async () => {
    due.mockResolvedValue([]);
    await build().run(now);
    expect(due).toHaveBeenCalledWith('tenant-1', 3, 25, now);
    settings.MANUAL_REVIEW_WARN_FIRST_DAYS = 2;
    settings.MANUAL_REVIEW_SWEEP_MAX_AGE_DAYS = 10;
    settings.MANUAL_REVIEW_WARN_LAST_BEFORE_MAX_DAYS = 2;
    await build().run(now);
    expect(due).toHaveBeenLastCalledWith('tenant-1', 2, 8, now);
  });

  it('the last warning never comes before the first', async () => {
    due.mockResolvedValue([]);
    settings.MANUAL_REVIEW_WARN_FIRST_DAYS = 10;
    settings.MANUAL_REVIEW_SWEEP_MAX_AGE_DAYS = 12;
    settings.MANUAL_REVIEW_WARN_LAST_BEFORE_MAX_DAYS = 5;
    await build().run(now);
    expect(due).toHaveBeenLastCalledWith('tenant-1', 10, 11, now);
  });

  it('does nothing when the warnings are disabled', async () => {
    settings.MANUAL_REVIEW_WARN_ENABLED = false;
    expect(await build().run(now)).toEqual({ tenants: 0, warned: 0 });
    expect(due).not.toHaveBeenCalled();
  });

  it('a failure in one workspace does not stop the run', async () => {
    due.mockRejectedValue(new Error('db'));
    expect(await build().run(now)).toEqual({ tenants: 1, warned: 0 });
  });
});
