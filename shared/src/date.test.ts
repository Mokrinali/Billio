import { describe, expect, it } from 'vitest';
import { addDaysIso, daysBetweenIso, displayToIso, formatDate, isIsoDate, isoToDisplay, parseDate, toIsoDate } from './date.ts';

describe('formatDate', () => {
  it('formats as dd.mm.yyyy', () => {
    expect(formatDate(new Date(2026, 11, 10))).toBe('10.12.2026');
    expect(formatDate(new Date(2026, 0, 5))).toBe('05.01.2026');
  });
});

describe('ISO dates', () => {
  it('converts between display and ISO', () => {
    expect(toIsoDate(new Date(2026, 11, 10))).toBe('2026-12-10');
    expect(isoToDisplay('2026-12-10')).toBe('10.12.2026');
    expect(isoToDisplay('2026-12-10T00:00:00.000Z')).toBe('10.12.2026');
    expect(displayToIso('5.1.2026')).toBe('2026-01-05');
    expect(displayToIso('31.02.2026')).toBeNull();
  });

  it('validates ISO dates', () => {
    expect(isIsoDate('2026-12-10')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('10.12.2026')).toBe(false);
  });

  it('adds days across months and years', () => {
    expect(addDaysIso('2026-12-25', 10)).toBe('2027-01-04');
    expect(addDaysIso('2026-02-27', 2)).toBe('2026-03-01');
  });
});

describe('parseDate', () => {
  it('parses dd.mm.yyyy', () => {
    const date = parseDate('10.12.2026');
    expect(date).not.toBeNull();
    expect(formatDate(date!)).toBe('10.12.2026');
  });

  it('accepts single-digit day and month', () => {
    expect(formatDate(parseDate('5.1.2026')!)).toBe('05.01.2026');
  });

  it.each(['', '2026-12-10', '31.02.2026', '00.01.2026', '10.13.2026', '10.12.26', '10..12.2026'])(
    'rejects %j',
    (text) => {
      expect(parseDate(text)).toBeNull();
    },
  );
});

describe('daysBetweenIso', () => {
  it('counts calendar days across months, years and leap days', () => {
    expect(daysBetweenIso('2026-11-28', '2026-12-01')).toBe(3);
    expect(daysBetweenIso('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysBetweenIso('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetweenIso('2026-12-01', '2026-12-01')).toBe(0);
    expect(daysBetweenIso('2026-12-05', '2026-12-01')).toBe(-4);
  });

  it('is not affected by daylight saving changes', () => {
    expect(daysBetweenIso('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetweenIso('2026-10-24', '2026-10-26')).toBe(2);
  });
});

describe('dates typed on a phone number pad', () => {
  it('accepts other separators and 8 bare digits', async () => {
    const { displayToIso } = await import('./date.ts');
    expect(displayToIso('20/12/2026')).toBe('2026-12-20');
    expect(displayToIso('20-12-2026')).toBe('2026-12-20');
    expect(displayToIso('20122026')).toBe('2026-12-20');
    expect(displayToIso('20.13.2026')).toBeNull();
    expect(displayToIso('2012202')).toBeNull();
  });
});
