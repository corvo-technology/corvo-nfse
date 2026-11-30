import { brtDayStart, brtMonthWindow, brtWeekWindow } from './brt-time';

describe('brt time', () => {
  it('starts the day at 03:00 UTC', () => {
    expect(brtDayStart(new Date('2026-11-05T10:00:00Z')).toISOString()).toBe(
      '2026-11-05T03:00:00.000Z',
    );
  });

  it('keeps the previous day until 03:00 UTC', () => {
    expect(brtDayStart(new Date('2026-11-05T02:59:00Z')).toISOString()).toBe(
      '2026-11-04T03:00:00.000Z',
    );
  });

  it('gives the month as São Paulo sees it', () => {
    const { start, end } = brtMonthWindow('2026-10');
    expect(start.toISOString()).toBe('2026-10-01T03:00:00.000Z');
    expect(end.toISOString()).toBe('2026-11-01T03:00:00.000Z');
  });

  it('rolls over the year', () => {
    expect(brtMonthWindow('2026-12').end.toISOString()).toBe(
      '2027-01-01T03:00:00.000Z',
    );
  });

  describe('week window (previous Friday 16:00 to this Friday 16:00, São Paulo)', () => {
    it('on Friday at 16:00 closes that very moment', () => {
      const week = brtWeekWindow(new Date('2026-11-27T19:00:00Z'));
      expect(week.end.toISOString()).toBe('2026-11-27T19:00:00.000Z');
      expect(week.start.toISOString()).toBe('2026-11-20T19:00:00.000Z');
      expect(week.key).toBe('2026-11-27');
      expect(week.firstDay).toEqual({ day: 21, month: 11 });
      expect(week.lastDay).toEqual({ day: 27, month: 11 });
      expect(week.previousStart.toISOString()).toBe('2026-11-13T19:00:00.000Z');
    });

    it('the catch-up, a Saturday rerun and even Thursday see the same week', () => {
      expect(brtWeekWindow(new Date('2026-11-27T21:00:00Z')).key).toBe(
        '2026-11-27',
      );
      expect(brtWeekWindow(new Date('2026-11-28T15:00:00Z')).key).toBe(
        '2026-11-27',
      );
      expect(brtWeekWindow(new Date('2026-12-03T15:00:00Z')).key).toBe(
        '2026-11-27',
      );
    });

    it('before 16:00 on Friday the week is still the previous one', () => {
      expect(brtWeekWindow(new Date('2026-11-27T18:59:00Z')).key).toBe(
        '2026-11-20',
      );
    });

    it('windows run back to back and rolls over month and year', () => {
      const a = brtWeekWindow(new Date('2027-01-01T19:00:00Z'));
      expect(a.key).toBe('2027-01-01');
      expect(a.firstDay).toEqual({ day: 26, month: 12 });
      // The week before closes exactly where this one opens.
      const before = brtWeekWindow(a.start);
      expect(before.end.getTime()).toBe(a.start.getTime());
      expect(before.key).toBe('2026-12-25');
      expect(a.previousStart.getTime() + 7 * 86_400_000).toBe(
        a.start.getTime(),
      );
    });
  });
});
