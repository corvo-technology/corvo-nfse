import type { ConfigService } from '@nestjs/config';
import type { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import type { TenantRecipientsService } from '@/modules/credits-alerts/tenant-recipients.service';
import type { EmailService } from '@/modules/email/application/email.service';
import { figures } from '../domain/mei-limit';
import type { MeiLimitRepository } from '../infra/mei-limit.repository';
import { MeiLimitNoticeService } from './mei-limit-notice.service';
import type { MeiLimitService } from './mei-limit.service';

const cents = (reais: number) => Math.round(reais * 100);

describe('MeiLimitNoticeService', () => {
  const now = new Date('2026-11-29T13:00:00Z');
  const listLiveMeiCompanies = jest.fn();
  const claimNotice = jest.fn();
  const releaseNotice = jest.fn();
  const year = jest.fn();
  const adminEmailsFor = jest.fn();
  const enqueueNotice = jest.fn();

  const build = () =>
    new MeiLimitNoticeService(
      {
        visit: async (_k: string, work: (t: string) => Promise<void>) => {
          await work('tenant-1');
        },
      } as unknown as TenantWorkDiscovery,
      {
        listLiveMeiCompanies,
        claimNotice,
        releaseNotice,
      } as unknown as MeiLimitRepository,
      { year } as unknown as MeiLimitService,
      { adminEmailsFor } as unknown as TenantRecipientsService,
      { enqueueNotice } as unknown as EmailService,
      {
        get: (k: string) =>
          k === 'APP_URL' ? 'https://app.example.com/app' : undefined,
      } as unknown as ConfigService,
    );

  const revenueOf = (total: number) =>
    year.mockResolvedValue({
      applicable: true,
      year: 2026,
      figures: figures({
        year: 2026,
        annualLimit: 81000,
        openingDate: null,
        revenue: { corvo: cents(total), portal: 0, manual: 0 },
      }),
    });

  beforeEach(() => {
    jest.resetAllMocks();
    listLiveMeiCompanies.mockResolvedValue([
      { id: 'company-1', legalName: 'Acme MEI', openingDate: null },
    ]);
    claimNotice.mockResolvedValue(true);
    adminEmailsFor.mockResolvedValue(['admin@empresa.com', 'dono@empresa.com']);
    enqueueNotice.mockResolvedValue(undefined);
  });

  const mails = () =>
    enqueueNotice.mock.calls as [
      string,
      { subject: string; text: string; html: string },
    ][];

  it('sends nothing below 80% of the limit', async () => {
    revenueOf(60000);
    await expect(build().run(now)).resolves.toEqual({ tenants: 1, sent: 0 });
    expect(claimNotice).not.toHaveBeenCalled();
    expect(enqueueNotice).not.toHaveBeenCalled();
  });

  it('at 80% e-mails every workspace admin once, in pt-BR, with the amounts and the tolerance', async () => {
    revenueOf(66000);
    await expect(build().run(now)).resolves.toEqual({ tenants: 1, sent: 1 });
    expect(claimNotice).toHaveBeenCalledWith('tenant-1', 'company-1', 2026, 80);
    expect(mails().map(([to]) => to)).toEqual([
      'admin@empresa.com',
      'dono@empresa.com',
    ]);
    const [, mail] = mails()[0];
    expect(mail.subject).toBe('Acme MEI chegou a 81,5% do teto do MEI');
    for (const text of [
      'R$ 66.000,00', // billed
      'R$ 81.000,00', // limit
      'R$ 15.000,00', // left
      'R$ 97.200,00', // tolerance
      'paga imposto sobre o que passou e vira ME',
      'exclusão do MEI vale desde janeiro',
      'https://app.example.com/app/companies/company-1',
    ])
      expect(mail.text).toContain(text);
    expect(mail.html).toContain('R$ 66.000,00');
  });

  it('past 100% sends the 100% e-mail with how far over the year is, and no 80% e-mail', async () => {
    revenueOf(85000);
    await expect(build().run(now)).resolves.toEqual({ tenants: 1, sent: 1 });
    expect(claimNotice).toHaveBeenCalledWith('tenant-1', 'company-1', 2026, 80);
    expect(claimNotice).toHaveBeenCalledWith(
      'tenant-1',
      'company-1',
      2026,
      100,
    );
    expect(mails()).toHaveLength(2); // one per admin, nothing for the 80% level
    const [, mail] = mails()[0];
    expect(mail.subject).toBe('Acme MEI passou do teto do MEI');
    expect(mail.text).toContain('Passou do teto em: R$ 4.000,00');
    expect(mail.text).toContain('R$ 85.000,00');
  });

  it('sends each level at most once per company and year: a claim already taken sends nothing', async () => {
    revenueOf(85000);
    claimNotice.mockResolvedValue(false);
    await expect(build().run(now)).resolves.toEqual({ tenants: 1, sent: 0 });
    expect(enqueueNotice).not.toHaveBeenCalled();
  });

  it('gives the claim back when the e-mail cannot be queued, so the next run tries again', async () => {
    revenueOf(66000);
    enqueueNotice.mockRejectedValue(new Error('queue down'));
    await expect(build().run(now)).resolves.toEqual({ tenants: 1, sent: 0 });
    expect(releaseNotice).toHaveBeenCalledWith(
      'tenant-1',
      'company-1',
      2026,
      80,
    );
  });

  it('does not claim anything when the workspace has no admin to tell', async () => {
    revenueOf(66000);
    adminEmailsFor.mockResolvedValue([]);
    await build().run(now);
    expect(enqueueNotice).not.toHaveBeenCalled();
  });

  it('skips a company that is not a MEI anymore', async () => {
    year.mockResolvedValue({
      applicable: false,
      year: 2026,
      figures: figures({
        year: 2026,
        annualLimit: 81000,
        openingDate: null,
        revenue: { corvo: cents(90000), portal: 0, manual: 0 },
      }),
    });
    await expect(build().run(now)).resolves.toEqual({ tenants: 1, sent: 0 });
    expect(claimNotice).not.toHaveBeenCalled();
  });
});
