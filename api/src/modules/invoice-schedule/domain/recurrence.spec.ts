import {
  firstOccurrenceAfter,
  isBusinessDay,
  occurrenceOn,
  todayInSaoPaulo,
  tomorrowInSaoPaulo,
} from './recurrence';

describe('occurrenceOn', () => {
  it('weekly adds 7 days per index', () => {
    expect(occurrenceOn('2026-11-02', 'WEEKLY', 0)).toBe('2026-11-02');
    expect(occurrenceOn('2026-11-02', 'WEEKLY', 3)).toBe('2026-11-23');
  });

  it('biweekly adds 14 days per index', () => {
    expect(occurrenceOn('2026-11-02', 'BIWEEKLY', 2)).toBe('2026-11-30');
  });

  it('monthly keeps the day and uses the last day of shorter months without drifting', () => {
    expect(occurrenceOn('2026-01-31', 'MONTHLY', 1)).toBe('2026-02-28');
    expect(occurrenceOn('2026-01-31', 'MONTHLY', 2)).toBe('2026-03-31');
    expect(occurrenceOn('2026-01-31', 'MONTHLY', 3)).toBe('2026-04-30');
    expect(occurrenceOn('2026-01-31', 'MONTHLY', 4)).toBe('2026-05-31');
  });

  it('monthly handles leap years and year changes', () => {
    expect(occurrenceOn('2028-01-31', 'MONTHLY', 1)).toBe('2028-02-29');
    expect(occurrenceOn('2026-11-15', 'MONTHLY', 2)).toBe('2027-01-15');
  });
});

describe('firstOccurrenceAfter', () => {
  it('returns the first occurrence strictly after the given date', () => {
    expect(firstOccurrenceAfter('2026-11-07', 'WEEKLY', '2026-11-09')).toEqual({
      index: 1,
      on: '2026-11-14',
    });
  });

  it('is strictly after: an occurrence on the same day does not count', () => {
    expect(firstOccurrenceAfter('2026-11-09', 'WEEKLY', '2026-11-09')).toEqual({
      index: 1,
      on: '2026-11-16',
    });
  });

  it('a long delay yields one single next occurrence (no back-fill)', () => {
    expect(firstOccurrenceAfter('2026-11-02', 'WEEKLY', '2026-12-01')).toEqual({
      index: 5,
      on: '2026-12-07',
    });
  });

  it('works for monthly clamped days', () => {
    expect(firstOccurrenceAfter('2026-01-31', 'MONTHLY', '2026-02-28')).toEqual(
      {
        index: 2,
        on: '2026-03-31',
      },
    );
  });

  it('a date before the anchor returns the anchor itself', () => {
    expect(firstOccurrenceAfter('2026-11-20', 'WEEKLY', '2026-11-01')).toEqual({
      index: 0,
      on: '2026-11-20',
    });
  });
});

describe('Sao Paulo dates', () => {
  it('todayInSaoPaulo is still the 6th at 02:30 UTC of the 7th', () => {
    expect(todayInSaoPaulo(new Date('2026-11-07T02:30:00Z'))).toBe(
      '2026-11-06',
    );
  });

  it('tomorrowInSaoPaulo follows São Paulo, not UTC', () => {
    expect(tomorrowInSaoPaulo(new Date('2026-11-07T02:30:00Z'))).toBe(
      '2026-11-07',
    );
  });

  it('isBusinessDay is Monday to Friday', () => {
    expect(isBusinessDay('2026-11-06')).toBe(true); // Friday
    expect(isBusinessDay('2026-11-07')).toBe(false); // Saturday
    expect(isBusinessDay('2026-11-08')).toBe(false); // Sunday
    expect(isBusinessDay('2026-11-09')).toBe(true); // Monday
  });
});

/** The old implementation, kept here as the reference: walks from the first occurrence. */
function walkedFirstOccurrenceAfter(
  anchorOn: string,
  frequency: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY',
  after: string,
) {
  let index = 0;
  let on = occurrenceOn(anchorOn, frequency, index);
  while (on <= after) {
    index += 1;
    on = occurrenceOn(anchorOn, frequency, index);
  }
  return { index, on };
}

describe('firstOccurrenceAfter (arithmetic)', () => {
  it('matches the step-by-step walk over many random anchors, frequencies and dates', () => {
    let seed = 20261128;
    const random = (max: number) => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return Math.floor((seed / 4294967296) * max);
    };
    const day = (offset: number) =>
      new Date(Date.UTC(2000, 0, 1) + offset * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const frequencies = ['WEEKLY', 'BIWEEKLY', 'MONTHLY'] as const;
    for (let i = 0; i < 3000; i++) {
      const anchor = day(random(365 * 12));
      const frequency = frequencies[random(3)];
      // Before, on and after the anchor, including the days around month ends.
      const after = day(random(365 * 14));
      expect(firstOccurrenceAfter(anchor, frequency, after)).toEqual(
        walkedFirstOccurrenceAfter(anchor, frequency, after),
      );
    }
  });

  it('handles clamped month ends exactly like the walk', () => {
    for (const anchor of ['2026-01-31', '2028-01-30', '2026-03-31']) {
      for (let d = 0; d < 800; d++) {
        const after = new Date(Date.UTC(2026, 0, 1) + d * 86_400_000)
          .toISOString()
          .slice(0, 10);
        expect(firstOccurrenceAfter(anchor, 'MONTHLY', after)).toEqual(
          walkedFirstOccurrenceAfter(anchor, 'MONTHLY', after),
        );
      }
    }
  });

  it('is instant for an anchor in the year 1', () => {
    const started = Date.now();
    const next = firstOccurrenceAfter('0001-01-03', 'WEEKLY', '2026-11-28');
    expect(next.on > '2026-11-28').toBe(true);
    expect(Date.now() - started).toBeLessThan(50);
  });
});
