import { EmailPreferencesService } from '@/modules/auth/application/email-preferences.service';
import type { AuthUser } from '@/modules/auth/domain/auth-user';
import { emailFrom } from '@/infra/external/email/email-provider';
import type { RenderedEmail } from '@/infra/external/email/email-templates';
import type { WeeklySummaryJobRef } from '@/infra/queues/email-job.types';
import { LifecycleEmailsService } from './lifecycle-emails.service';
import type { IssuedRow } from './infra/weekly-stats.repository';

const tenantId = '3f2b6c1e-8a4d-4c55-9b0e-1d2f3a4b5c6d';
// Friday 2026-11-27, 16:00 in São Paulo.
const now = new Date('2026-11-27T19:00:00Z');

const owner = (over: Partial<AuthUser> = {}): AuthUser => ({
  id: tenantId,
  email: 'Dono@Example.com',
  name: 'Maria Souza',
  emailVerifiedAt: null,
  primaryIdentityType: null,
  createdAt: now,
  updatedAt: now,
  ...over,
});

const issued = (over: Partial<IssuedRow> = {}): IssuedRow => ({
  type: 'nfse',
  companyId: 'c1',
  count: 47,
  totalCents: 3_842_000,
  ...over,
});

function build(
  options: {
    on?: boolean;
    users?: AuthUser[];
    week?: IssuedRow[];
    certificates?: Array<{
      companyId: string;
      companyName: string;
      validUntil: Date;
    }>;
    names?: Map<string, string>;
    previous?: IssuedRow[];
    rejected?: number;
    manualReview?: number;
    credits?: { included: number; remaining: number };
    mei?: Array<{
      name: string;
      percentUsed: number;
      revenue: number;
      status: string;
    }>;
    meiFails?: boolean;
    claimed?: boolean;
    /** An additional workspace of its owner, and whether it has a company. */
    additional?: boolean;
    company?: boolean;
    /** Readers who belong to more than one workspace. */
    severalFor?: string[];
    dailyCount?: number;
    publicApi?: string | null;
    from?: string;
  } = {},
) {
  const rows = new Set<string>();
  const ledger = {
    claim: jest.fn(async (_t: string, kind: string, period: string) => {
      if (options.claimed === false) return false;
      const key = `${kind}|${period}`;
      if (rows.has(key)) return false;
      rows.add(key);
      return true;
    }),
    release: jest.fn(async (_t: string, kind: string, period: string) => {
      rows.delete(`${kind}|${period}`);
    }),
    // A lifecycle e-mail already went out today: the old rule would stop everything else.
    countSince: jest.fn().mockResolvedValue(options.dailyCount ?? 1),
  };
  const settings = {
    isOn: jest.fn((flag: string) =>
      flag === 'weeklySummary' ? (options.on ?? true) : true,
    ),
  };
  const weekly = {
    issuedBetween: jest
      .fn()
      .mockImplementation((_t: string, from: Date) =>
        Promise.resolve(
          from.getTime() === new Date('2026-11-20T19:00:00Z').getTime()
            ? (options.week ?? [issued()])
            : (options.previous ?? [
                issued({ count: 42, totalCents: 3_430_000 }),
              ]),
        ),
      ),
    topCustomers: jest
      .fn()
      .mockResolvedValue([{ name: 'Ana Silva', totalCents: 1_200_000 }]),
    rejectedBetween: jest.fn().mockResolvedValue(options.rejected ?? 0),
    inManualReview: jest.fn().mockResolvedValue(options.manualReview ?? 0),
    expiringCertificates: jest
      .fn()
      .mockResolvedValue(options.certificates ?? []),
    hasCompany: jest.fn().mockResolvedValue(options.company ?? true),
    companyNames: jest
      .fn()
      .mockResolvedValue(options.names ?? new Map([['c1', 'Acme']])),
  };
  const recipients = {
    ownerUsersFor: jest.fn().mockResolvedValue(options.users ?? [owner()]),
    isAdditionalWorkspace: jest
      .fn()
      .mockResolvedValue(options.additional ?? false),
    workspaceLabelFor: jest.fn().mockResolvedValue({
      name: 'Estúdio <b>',
      readerIds: new Set(options.severalFor ?? []),
    }),
  };
  const credits = options.credits ?? { included: 100, remaining: 80 };
  const usage = {
    status: jest.fn().mockResolvedValue({
      included_remaining: credits.remaining,
      avulsoBalance: 0,
      period: { included: credits.included },
    }),
  };
  const email = { enqueueNotice: jest.fn().mockResolvedValue(undefined) };
  const env: Record<string, string | undefined> = {
    APP_URL: 'https://www.corvo.tech/app',
    PUBLIC_API_URL:
      options.publicApi === null ? undefined : 'https://api.corvo.tech',
    AUTH_CSRF: 'unused',
    WEEKLY_SUMMARY_FROM: options.from,
  };
  const held = new Map<string, string>();
  let tokens = 0;
  const locks = {
    acquire: jest.fn(async (key: string, { ttlMs }: { ttlMs: number }) => {
      if (held.has(key)) return null;
      const token = `t${++tokens}`;
      held.set(key, token);
      return { key, token, ttlMs };
    }),
    release: jest.fn(async (lock: { key: string; token: string }) => {
      if (held.get(lock.key) !== lock.token) return false;
      return held.delete(lock.key);
    }),
  };
  const config = {
    get: jest.fn((key: string, fallback?: string) => env[key] ?? fallback),
    getOrThrow: jest.fn().mockReturnValue({
      csrfSigningSecret: 'a-signing-secret-with-at-least-32-chars!!',
    }),
  };
  const preferences = new EmailPreferencesService(config as never, {} as never);
  const pace = { perDay: jest.fn().mockResolvedValue(null) };
  const meiCompanies = options.mei ?? [];
  const meiRepository = {
    listLiveMeiCompanies: jest.fn(async () => {
      if (options.meiFails) throw new Error('db down');
      return meiCompanies.map((c, i) => ({
        id: `m${i}`,
        legalName: c.name,
        openingDate: null,
      }));
    }),
  };
  const mei = {
    year: jest.fn(async (_t: string, _e: string, id: string) => {
      const c = meiCompanies[Number(id.slice(1))];
      return {
        applicable: true,
        figures: {
          status: c.status,
          percentUsed: c.percentUsed,
          limit: 81000,
          revenue: { total: c.revenue },
        },
      };
    }),
  };
  const service = new LifecycleEmailsService(
    settings as never,
    ledger as never,
    {} as never,
    recipients as never,
    usage as never,
    email as never,
    config as never,
    locks as never,
    weekly as never,
    preferences,
    pace as never,
    mei as never,
    meiRepository as never,
  );
  const sent = () =>
    (
      email.enqueueNotice.mock.calls as unknown as Array<
        [
          string,
          {
            subject: string;
            html: string;
            text: string;
            from?: string;
            replyTo: string;
            headers: Record<string, string>;
          },
        ]
      >
    ).map(([to, message]) => ({ to, ...message }));
  return {
    service,
    ledger,
    settings,
    weekly,
    recipients,
    email,
    sent,
    preferences,
  };
}

describe('LifecycleEmailsService.sendWeeklySummary', () => {
  it('always sends for a first workspace, even a quiet one with no company', async () => {
    const f = build({ week: [], company: false });
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('sent');
  });

  it.each([
    ['without a company', { company: false }],
    ['without activity in the week', { week: [] }],
  ])('skips an additional workspace %s, claiming nothing', async (_, over) => {
    const f = build({ additional: true, ...over });
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe(
      'nothing-to-report',
    );
    expect(f.ledger.claim).not.toHaveBeenCalled();
    expect(f.email.enqueueNotice).not.toHaveBeenCalled();
  });

  it.each([
    ['issued notes', {}],
    ['only rejected notes', { week: [], rejected: 1 }],
  ])('sends for an additional workspace with %s', async (_, over) => {
    const f = build({ additional: true, ...over });
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('sent');
  });

  it('names the workspace to a reader who has several, escaped', async () => {
    const f = build({ severalFor: [tenantId] });
    await f.service.sendWeeklySummary(tenantId, now);
    const [mail] = f.sent();
    expect(mail.subject.startsWith('Estúdio <b>: ')).toBe(true);
    expect(mail.text).toContain('Estúdio <b>');
    expect(mail.html).toContain('Estúdio &lt;b&gt;');
    expect(mail.html).not.toContain('Estúdio <b>');
  });

  it('does not name it to a reader with a single workspace', async () => {
    const f = build();
    await f.service.sendWeeklySummary(tenantId, now);
    const [mail] = f.sent();
    expect(mail.subject.startsWith('Sua semana')).toBe(true);
    expect(mail.html).not.toContain('Estúdio');
  });

  it('adds a line per MEI company at 80% of the limit or more, the fullest first, capped at 3 plus "+ N"', async () => {
    const mei = (name: string, percentUsed: number, status = 'near') => ({
      name,
      percentUsed,
      revenue: (81000 * percentUsed) / 100,
      status,
    });
    const f = build({
      mei: [
        mei('Padaria', 84),
        mei('Calma', 30, 'ok'),
        mei('Loja A', 112.4, 'exceeded'),
        mei('Loja B', 90.9),
        mei('Loja C', 81),
        mei('Loja D', 85),
      ],
    });
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('sent');
    const [mail] = f.sent();
    expect(mail.text).toContain(
      'MEI Loja A: 112% do teto do ano (R$ 91.044 de R$ 81.000)',
    );
    expect(mail.text).toContain('MEI Loja B: 90% do teto do ano');
    expect(mail.text).toContain('MEI Loja D: 85% do teto do ano');
    expect(mail.text).not.toContain('MEI Padaria');
    expect(mail.text).not.toContain('MEI Calma');
    expect(mail.text).toContain('+ 2 empresas MEI perto do teto');
    expect(mail.html).toContain('Pede atenção');
  });

  it('shows the exact example line', async () => {
    const f = build({
      mei: [
        { name: 'Padaria', percentUsed: 84, revenue: 68040, status: 'near' },
      ],
    });
    await f.service.sendWeeklySummary(tenantId, now);
    expect(f.sent()[0].text).toContain(
      'MEI Padaria: 84% do teto do ano (R$ 68.040 de R$ 81.000)',
    );
  });

  it('a failure reading the MEI limit only leaves the lines out', async () => {
    const f = build({ meiFails: true });
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('sent');
    expect(f.sent()[0].text).not.toContain('MEI');
  });

  it('sends the full version to a week with live notes', async () => {
    const f = build();
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('sent');
    const [mail] = f.sent();
    expect(mail.to).toBe('dono@example.com');
    expect(mail.subject).toBe('Sua semana na Corvo: 47 notas, R$ 38.420');
    expect(mail.html).toContain('Por tipo');
    expect(mail.html).toContain('↑ 12% nas notas');
    expect(mail.html).toContain('21/11 – 27/11');
  });

  it('sends the short version, no numbers table, to a week without notes', async () => {
    const f = build({ week: [], previous: [] });
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('sent');
    const [mail] = f.sent();
    expect(mail.subject).toBe('Sua semana na Corvo: semana tranquila');
    expect(mail.html).toContain('semana parada por aqui');
    expect(mail.html).not.toContain('Por tipo');
    expect(mail.text).toContain('Sua conta está pronta para emitir');
  });

  it('keeps the attention items on a week without notes', async () => {
    const f = build({ week: [], previous: [], rejected: 2, manualReview: 1 });
    await f.service.sendWeeklySummary(tenantId, now);
    const [mail] = f.sent();
    expect(mail.html).toContain('Pede atenção');
    expect(mail.text).toContain('2 notas rejeitadas');
    expect(mail.text).toContain('1 nota em revisão manual');
    expect(mail.subject).toContain('pedem atenção');
  });

  it('adds the credits line only when they run out', async () => {
    const low = build({ credits: { included: 100, remaining: 12 } });
    await low.service.sendWeeklySummary(tenantId, now);
    expect(low.sent()[0].text).toContain('Restam 12 notas de serviço');
    const fine = build({ credits: { included: 100, remaining: 90 } });
    await fine.service.sendWeeklySummary(tenantId, now);
    expect(fine.sent()[0].html).not.toContain('Pede atenção');
  });

  it('without WEEKLY_SUMMARY_FROM it goes out from EMAIL_FROM', async () => {
    const f = build();
    await f.service.sendWeeklySummary(tenantId, now);
    const [[, message]] = f.email.enqueueNotice.mock.calls as unknown as Array<
      [string, RenderedEmail]
    >;
    expect(message.from).toBeUndefined();
    expect(
      emailFrom(
        { ...message, to: ['dono@example.com'] },
        'Acme <no-reply@example.com>',
      ),
    ).toBe('Acme <no-reply@example.com>');
  });

  it('sends from WEEKLY_SUMMARY_FROM when set, with reply-to and the unsubscribe headers', async () => {
    const f = build({ from: 'Ana <ana@example.com>' });
    await f.service.sendWeeklySummary(tenantId, now);
    const [mail] = f.sent();
    expect(mail.from).toBe('Ana <ana@example.com>');
    expect(mail.replyTo).toBe('pedro@corvo.tech');
    expect(mail.headers['List-Unsubscribe-Post']).toBe(
      'List-Unsubscribe=One-Click',
    );
    expect(mail.headers['List-Unsubscribe']).toMatch(
      /^<https:\/\/api\.corvo\.tech\/v1\/email-preferences\/weekly-summary\/unsubscribe\?token=/,
    );
    expect(mail.html).toContain('https://www.corvo.tech/unsubscribe?token=');
  });

  it('the link in the e-mail carries a token that verifies for that reader', async () => {
    const f = build();
    await f.service.sendWeeklySummary(tenantId, now);
    const token = decodeURIComponent(
      /unsubscribe\?token=([^"&]+)/.exec(f.sent()[0].html)![1],
    );
    expect(f.preferences.verifyUnsubscribeToken(token)).toBe(tenantId);
  });

  it('without PUBLIC_API_URL only the page link is offered, never the one-click post', async () => {
    const f = build({ publicApi: null });
    await f.service.sendWeeklySummary(tenantId, now);
    const [mail] = f.sent();
    expect(mail.headers['List-Unsubscribe']).toMatch(/\/unsubscribe\?token=/);
    expect(mail.headers['List-Unsubscribe-Post']).toBeUndefined();
  });

  it('respects the preference: a reader who turned it off gets nothing, and nothing is claimed', async () => {
    const f = build({ users: [owner({ weeklySummaryEnabled: false })] });
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe(
      'no-recipients',
    );
    expect(f.email.enqueueNotice).not.toHaveBeenCalled();
    expect(f.ledger.claim).not.toHaveBeenCalled();
  });

  it('with two admins, only the one who kept it on gets it, each with their own link', async () => {
    const other = owner({ id: 'u2', email: 'b@example.com' });
    const off = owner({
      id: 'u3',
      email: 'c@example.com',
      weeklySummaryEnabled: false,
    });
    const f = build({ users: [owner(), other, off] });
    await f.service.sendWeeklySummary(tenantId, now);
    expect(f.sent().map((m) => m.to)).toEqual([
      'dono@example.com',
      'b@example.com',
    ]);
    expect(f.sent()[0].html).not.toBe(f.sent()[1].html);
  });

  it('is off when the flag is off', async () => {
    const f = build({ on: false });
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('off');
    expect(f.recipients.ownerUsersFor).not.toHaveBeenCalled();
  });

  it('never sends twice for the same week, even with two workers (ledger dedupe)', async () => {
    const f = build();
    const [a, b] = await Promise.all([
      f.service.sendWeeklySummary(tenantId, now),
      f.service.sendWeeklySummary(tenantId, now),
    ]);
    expect([a, b].sort()).toEqual(['already-sent', 'sent']);
    expect(f.email.enqueueNotice).toHaveBeenCalledTimes(1);
    expect(f.ledger.claim).toHaveBeenCalledWith(
      tenantId,
      'weekly-summary',
      '2026-11-27',
    );
    // The catch-up two hours later and a Saturday rerun are the same week.
    expect(
      await f.service.sendWeeklySummary(
        tenantId,
        new Date('2026-11-27T21:00:00Z'),
      ),
    ).toBe('already-sent');
    expect(
      await f.service.sendWeeklySummary(
        tenantId,
        new Date('2026-11-28T15:00:00Z'),
      ),
    ).toBe('already-sent');
  });

  it('the next Friday is a new week and sends again', async () => {
    const f = build();
    await f.service.sendWeeklySummary(tenantId, now);
    expect(
      await f.service.sendWeeklySummary(
        tenantId,
        new Date('2026-12-04T19:00:00Z'),
      ),
    ).toBe('sent');
  });

  it('is not held back by the one-lifecycle-e-mail-a-day rule', async () => {
    const f = build({ dailyCount: 3 });
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('sent');
    expect(f.ledger.countSince).not.toHaveBeenCalled();
  });

  it('gives the claim back when queueing fails, so the next run can try again', async () => {
    const f = build();
    f.email.enqueueNotice.mockRejectedValueOnce(new Error('queue down'));
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('failed');
    expect(f.ledger.release).toHaveBeenCalledWith(
      tenantId,
      'weekly-summary',
      '2026-11-27',
    );
    expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('sent');
  });

  describe('after a queued copy fails for good', () => {
    const later = new Date('2026-11-27T21:00:00Z');
    type Call = [string, unknown, WeeklySummaryJobRef];
    const calls = (f: ReturnType<typeof build>) =>
      f.email.enqueueNotice.mock.calls as unknown as Call[];

    it('the next run of the week sends it', async () => {
      const f = build();
      await f.service.sendWeeklySummary(tenantId, now);
      const [to, , ref] = calls(f)[0];
      expect(ref).toEqual({
        tenantId,
        kind: 'weekly-summary',
        period: '2026-11-27',
        markerToken: expect.any(String) as string,
      });
      await f.service.releaseWeeklySummary(ref, to);
      expect(f.ledger.release).toHaveBeenCalledWith(
        tenantId,
        'weekly-summary',
        '2026-11-27',
      );
      expect(await f.service.sendWeeklySummary(tenantId, later)).toBe('sent');
      expect(f.email.enqueueNotice).toHaveBeenCalledTimes(2);
    });

    it('with two readers, only the one who missed it gets a new copy', async () => {
      const f = build({
        users: [owner(), owner({ id: 'u2', email: 'b@example.com' })],
      });
      await f.service.sendWeeklySummary(tenantId, now);
      const [to, , ref] = calls(f)[1];
      await f.service.releaseWeeklySummary(ref, to);
      expect(await f.service.sendWeeklySummary(tenantId, later)).toBe('sent');
      expect(calls(f).map((call) => call[0])).toEqual([
        'dono@example.com',
        'b@example.com',
        'b@example.com',
      ]);
    });

    it('a queueing failure halfway does not repeat the copy already queued', async () => {
      const f = build({
        users: [owner(), owner({ id: 'u2', email: 'b@example.com' })],
      });
      f.email.enqueueNotice
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('queue down'));
      expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('failed');
      expect(await f.service.sendWeeklySummary(tenantId, later)).toBe('sent');
      expect(calls(f).map((call) => call[0])).toEqual([
        'dono@example.com',
        'b@example.com',
        'b@example.com',
      ]);
    });
  });

  it('counts live notes only: the queries are asked for the week and the one before', async () => {
    const f = build();
    await f.service.sendWeeklySummary(tenantId, now);
    expect(f.weekly.issuedBetween).toHaveBeenCalledWith(
      tenantId,
      new Date('2026-11-20T19:00:00Z'),
      new Date('2026-11-27T19:00:00Z'),
    );
    expect(f.weekly.issuedBetween).toHaveBeenCalledWith(
      tenantId,
      new Date('2026-11-13T19:00:00Z'),
      new Date('2026-11-20T19:00:00Z'),
    );
  });

  describe('a workspace with hundreds of companies', () => {
    const many = (n: number) => {
      const week = Array.from({ length: n }, (_, i) =>
        issued({
          companyId: `c${i}`,
          count: 3,
          totalCents: 1_000_00 + i * 100,
        }),
      );
      const names = new Map(
        week.map((row, i) => [
          row.companyId,
          `COMERCIO DE PRODUTOS ALIMENTICIOS E DISTRIBUIDORA ${i} LTDA EPP`,
        ]),
      );
      const certificates = week.map((row, i) => ({
        companyId: row.companyId,
        companyName: names.get(row.companyId)!,
        validUntil: new Date(now.getTime() + (i + 1) * 3_600_000),
      }));
      return { week, names, certificates };
    };

    it('stays small, keeps the footer link, and caps companies and certificates', async () => {
      const f = build({ ...many(300), rejected: 1 });
      expect(await f.service.sendWeeklySummary(tenantId, now)).toBe('sent');
      const [mail] = f.sent();
      expect(Buffer.byteLength(mail.html)).toBeLessThan(60_000);
      expect(mail.html).toContain('/unsubscribe?token=');
      expect(mail.html).toContain('Parar de receber o resumo semanal');
      // Top 5 companies plus one row for the other 295.
      expect(mail.html).toContain('+ 295 outras empresas');
      expect(mail.text).toContain('+ 295 outras empresas: 885 ');
      // 3 certificate lines plus one "+ 297".
      expect(mail.text.match(/Certificado A1 de/g)).toHaveLength(3);
      expect(mail.text).toContain('+ 297 certificados vencendo');
      // Names are cut.
      expect(mail.html).not.toContain('PRODUTOS ALIMENTICIOS E DISTRIBUIDORA');
      expect(mail.html).toContain('…');
    });

    it('asks the database a bounded number of questions, not one per company', async () => {
      const f = build(many(300));
      await f.service.sendWeeklySummary(tenantId, now);
      expect(f.weekly.issuedBetween).toHaveBeenCalledTimes(2);
      expect(f.weekly.topCustomers).toHaveBeenCalledTimes(1);
      expect(f.weekly.rejectedBetween).toHaveBeenCalledTimes(1);
      expect(f.weekly.inManualReview).toHaveBeenCalledTimes(1);
      expect(f.weekly.expiringCertificates).toHaveBeenCalledTimes(1);
      expect(f.weekly.companyNames).toHaveBeenCalledTimes(1);
    });
  });
});
