import { describe, expect, it } from 'vitest';
import { formatDate, parseDate } from './date.ts';

describe('formatDate', () => {
  it('formats as dd.mm.yyyy', () => {
    expect(formatDate(new Date(2026, 11, 10))).toBe('10.12.2026');
    expect(formatDate(new Date(2026, 0, 5))).toBe('05.01.2026');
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

  it.each(['', '2026-12-10', '31.02.2026', '00.01.2026', '10.13.2026', '10/12/2026'])(
    'rejects %j',
    (text) => {
      expect(parseDate(text)).toBeNull();
    },
  );
});
