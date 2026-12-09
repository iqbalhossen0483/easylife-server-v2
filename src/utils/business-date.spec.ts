import {
  betweenBusinessDays,
  businessDateStr,
  businessDay,
  dayRange,
  isDateStr,
  shiftDateStr,
} from './business-date';

describe('business-date (Asia/Dhaka, UTC+06:00)', () => {
  it('uses the Bangladesh date, not the UTC date', () => {
    // 2026-12-09 20:30 UTC is already 2026-12-10 02:30 in Dhaka
    expect(businessDateStr(new Date('2026-12-09T20:30:00Z'))).toBe(
      '2026-12-10',
    );
    // 2026-12-09 17:59 UTC is still 2026-12-09 23:59 in Dhaka
    expect(businessDateStr(new Date('2026-12-09T17:59:00Z'))).toBe(
      '2026-12-09',
    );
  });

  it('gives month and year of the business date', () => {
    const d = businessDay(new Date('2026-12-31T19:00:00Z')); // Jan 1 01:00 local
    expect(d).toMatchObject({ dateStr: '2027-01-01', year: 2027, month: 1 });
  });

  it('maps a day to [local midnight, next local midnight)', () => {
    const { start, end } = dayRange('2026-12-09');
    expect(start.toISOString()).toBe('2026-12-08T18:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-09T18:00:00.000Z');
  });

  it('validates calendar dates', () => {
    expect(isDateStr('2026-02-28')).toBe(true);
    expect(isDateStr('2026-02-30')).toBe(false);
    expect(isDateStr('2026-2-3')).toBe(false);
    expect(() => dayRange('nope')).toThrow('YYYY-MM-DD');
  });

  it('shifts dates across month boundaries', () => {
    expect(shiftDateStr('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDateStr('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('rejects an inverted range', () => {
    expect(() => betweenBusinessDays('2026-12-10', '2026-12-09')).toThrow(
      'start_date must not be after end_date',
    );
    expect(() => betweenBusinessDays('2026-12-09', '2026-12-09')).not.toThrow();
  });
});
