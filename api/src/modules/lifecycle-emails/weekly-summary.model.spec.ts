import type {
  ExpiringCertificate,
  IssuedRow,
} from './infra/weekly-stats.repository';
import { mergeCustomers } from './infra/weekly-stats.repository';
import {
  attentionItems,
  certificateItems,
  meiItems,
  changeBetween,
  creditsItem,
  shortName,
  summarizeIssued,
  weeklyVersion,
} from './weekly-summary.model';

const row = (over: Partial<IssuedRow>): IssuedRow => ({
  type: 'nfse',
  companyId: 'c1',
  count: 1,
  totalCents: 10_000,
  ...over,
});

describe('summarizeIssued (count and value math)', () => {
  it('adds the notes and the value, kinds in fixed order, only kinds with notes', () => {
    const result = summarizeIssued(
      [
        row({ type: 'nfce', count: 3, totalCents: 30_000 }),
        row({ type: 'nfse', count: 40, totalCents: 400_000 }),
        row({ type: 'nfe', count: 0, totalCents: 0 }),
      ],
      new Map(),
    );
    expect(result.count).toBe(43);
    expect(result.totalCents).toBe(430_000);
    expect(result.byType.map((t) => t.type)).toEqual(['nfse', 'nfce']);
  });

  it('shows the per-company table only with more than one company', () => {
    const one = summarizeIssued(
      [row({ companyId: 'a' }), row({ type: 'nfe', companyId: 'a' })],
      new Map([['a', 'Acme']]),
    );
    expect(one.byCompany).toEqual([]);
    const two = summarizeIssued(
      [
        row({ companyId: 'a', totalCents: 5_000 }),
        row({ companyId: 'b', totalCents: 9_000 }),
      ],
      new Map([
        ['a', 'Acme'],
        ['b', 'Beta'],
      ]),
    );
    expect(two.byCompany.map((c) => c.name)).toEqual(['Beta', 'Acme']);
  });

  it('an empty week is zero everywhere', () => {
    expect(summarizeIssued([], new Map())).toEqual({
      count: 0,
      totalCents: 0,
      byType: [],
      byCompany: [],
    });
  });
});

describe('changeBetween (week over week)', () => {
  it('gives the percentage up and down', () => {
    expect(changeBetween(112, 100)).toEqual({ kind: 'up', percent: 12 });
    expect(changeBetween(75, 100)).toEqual({ kind: 'down', percent: 25 });
    expect(changeBetween(100, 100)).toEqual({ kind: 'flat' });
  });

  it('never divides by a zero previous week', () => {
    expect(changeBetween(47, 0)).toEqual({ kind: 'new' });
    expect(changeBetween(0, 0)).toEqual({ kind: 'none' });
  });

  it('a week that fell to zero is down 100%', () => {
    expect(changeBetween(0, 20)).toEqual({ kind: 'down', percent: 100 });
  });
});

describe('weeklyVersion (every workspace gets one)', () => {
  it('full with live notes, short without', () => {
    expect(weeklyVersion(1)).toBe('full');
    expect(weeklyVersion(0)).toBe('short');
  });
});

describe('attention items', () => {
  const now = new Date('2026-11-27T19:00:00Z');
  const cert = (name: string, days: number): ExpiringCertificate => ({
    companyId: name,
    companyName: name,
    validUntil: new Date(now.getTime() + days * 86_400_000 - 1000),
  });

  it('certificates: only those ending in 30 days or less, expired ones too', () => {
    const items = certificateItems(
      [cert('Acme', 12), cert('Beta', 45), cert('Velha', -3)],
      now,
    );
    expect(items).toEqual([
      expect.objectContaining({
        companyName: 'Velha',
        days: -3,
        expired: true,
      }),
      { kind: 'certificate', companyName: 'Acme', days: 12, expired: false },
    ]);
  });

  it('credits: only when running out, with the forecast only when it means something', () => {
    expect(creditsItem({ included: 100, remaining: 60, perDay: 3 })).toBeNull();
    expect(creditsItem({ included: 100, remaining: 18, perDay: 3 })).toEqual({
      kind: 'credits',
      remaining: 18,
      weeksLeft: 1,
    });
    expect(creditsItem({ included: 100, remaining: 18, perDay: null })).toEqual(
      { kind: 'credits', remaining: 18, weeksLeft: null },
    );
    // 18 notes at 0.1 a day is 25 weeks: too far to be useful.
    expect(creditsItem({ included: 100, remaining: 18, perDay: 0.1 })).toEqual({
      kind: 'credits',
      remaining: 18,
      weeksLeft: null,
    });
    expect(creditsItem({ included: 100, remaining: 0, perDay: 3 })).toEqual({
      kind: 'credits',
      remaining: 0,
      weeksLeft: null,
    });
  });

  it('credits: an account that never used them has nothing to report', () => {
    expect(creditsItem({ included: 0, remaining: 0, perDay: null })).toBeNull();
    expect(creditsItem({ included: 0, remaining: 3, perDay: null })).toEqual({
      kind: 'credits',
      remaining: 3,
      weeksLeft: null,
    });
  });

  it('lists only what applies, rejected first, and is empty when nothing does', () => {
    expect(
      attentionItems({
        rejected: 0,
        manualReview: 0,
        certificates: [],
        credits: null,
      }),
    ).toEqual([]);
    const all = attentionItems({
      rejected: 2,
      manualReview: 1,
      certificates: [
        { kind: 'certificate', companyName: 'Acme', days: 5, expired: false },
      ],
      credits: { kind: 'credits', remaining: 4, weeksLeft: 2 },
    });
    expect(all.map((i) => i.kind)).toEqual([
      'rejected',
      'manual-review',
      'certificate',
      'credits',
    ]);
  });
});

describe('mergeCustomers', () => {
  it('adds the same name across kinds of note and keeps the top ones', () => {
    expect(
      mergeCustomers(
        [
          { name: 'Ana', totalCents: 100 },
          { name: 'Beta', totalCents: 500 },
          { name: 'Ana', totalCents: 600 },
          { name: 'Casa', totalCents: 50 },
        ],
        2,
      ),
    ).toEqual([
      { name: 'Ana', totalCents: 700 },
      { name: 'Beta', totalCents: 500 },
    ]);
  });
});

describe('caps', () => {
  it('companies: top 5 by value, then one row adding up the rest', () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      row({ companyId: `c${i}`, count: 2, totalCents: (i + 1) * 1_000 }),
    );
    const result = summarizeIssued(rows, new Map());
    expect(result.byCompany).toHaveLength(6);
    expect(result.byCompany[0].totalCents).toBe(12_000);
    expect(result.byCompany[5]).toEqual({
      companyId: 'others',
      name: '+ 7 outras empresas',
      count: 14,
      totalCents: 28_000,
    });
  });

  it('exactly 5 or 6 companies: no "others" row for one company, which fits on its own line', () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => row({ companyId: `c${i}` }));
    expect(summarizeIssued(rows(5), new Map()).byCompany).toHaveLength(5);
    expect(summarizeIssued(rows(6), new Map()).byCompany[5].name).toBe(
      '+ 1 outra empresa',
    );
  });

  it('certificates: 3 lines, expired and soonest first, then "+ N"', () => {
    const now = new Date('2026-11-27T19:00:00Z');
    const certs = [20, 5, -2, 12, 28, 1].map((days, i) => ({
      companyId: `c${i}`,
      companyName: `Empresa ${days}`,
      validUntil: new Date(now.getTime() + days * 86_400_000 - 1000),
    }));
    const items = certificateItems(certs, now);
    expect(items).toHaveLength(4);
    expect(items.slice(0, 3).map((i) => i.kind)).toEqual([
      'certificate',
      'certificate',
      'certificate',
    ]);
    expect(items[0]).toMatchObject({ companyName: 'Empresa -2' });
    expect(items[3]).toEqual({ kind: 'certificates-more', count: 3 });
  });

  it('long names are cut to 32 characters with an ellipsis', () => {
    const name =
      'COMERCIO DE PRODUTOS ALIMENTICIOS E DISTRIBUIDORA XYZ LTDA EPP';
    expect(shortName(name)).toHaveLength(32);
    expect(shortName(name).endsWith('…')).toBe(true);
    expect(shortName('Padaria Estrela')).toBe('Padaria Estrela');
    expect(shortName('Café São João 🥐')).toBe('Café São João 🥐');
  });

  it('MEI: only companies at 80% or more, fullest first, 3 lines plus "+ N"', () => {
    const c = (
      companyName: string,
      percentUsed: number,
      status: 'ok' | 'near' | 'exceeded',
    ) => ({
      companyName,
      status,
      percentUsed,
      revenue: 1000,
      limit: 81000,
    });
    const items = meiItems([
      c('A', 82.7, 'near'),
      c('B', 10, 'ok'),
      c('C', 130, 'exceeded'),
      c('D', 95, 'near'),
      c('E', 88, 'near'),
    ]);
    expect(
      items.map((i) => (i.kind === 'mei' ? i.companyName : i.kind)),
    ).toEqual(['C', 'D', 'E', 'mei-more']);
    expect(items[3]).toEqual({ kind: 'mei-more', count: 1 });
    expect(items[0]).toMatchObject({ percent: 130, limit: 81000 });
    expect(meiItems([c('B', 10, 'ok')])).toEqual([]);
  });
});
