import { dpsIssuedAt } from './dps-issued-at';

describe('dpsIssuedAt', () => {
  it('backs a normal instant off by 60 s', () => {
    const createdAt = new Date('2026-12-07T15:00:30.000Z');
    expect(dpsIssuedAt({ createdAt }).toISOString()).toBe(
      '2026-12-07T14:59:30.000Z',
    );
  });

  it('never goes before 00:00 in São Paulo', () => {
    // 00:00:30 in São Paulo (UTC-3)
    const createdAt = new Date('2026-12-07T03:00:30.000Z');
    expect(dpsIssuedAt({ createdAt }).toISOString()).toBe(
      '2026-12-07T03:00:00.000Z',
    );
  });

  it('keeps a scheduled instant at the start of the day unchanged', () => {
    const scheduledFor = new Date('2026-12-08T03:00:00.000Z');
    const createdAt = new Date('2026-12-07T15:00:00.000Z');
    expect(dpsIssuedAt({ createdAt, scheduledFor })).toEqual(scheduledFor);
  });
});
