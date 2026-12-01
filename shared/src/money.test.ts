import { describe, expect, it } from 'vitest';
import { formatMinor, formatMoney, parseMoney } from './money.ts';

describe('formatMinor', () => {
  it.each([
    [0, '0.00'],
    [5, '0.05'],
    [100, '1.00'],
    [99999, '999.99'],
    [100000, '1,000.00'],
    [720000, '7,200.00'],
    [610169, '6,101.69'],
    [100000000, '1,000,000.00'],
    [-123456, '-1,234.56'],
  ])('%i -> %s', (minor, text) => {
    expect(formatMinor(minor)).toBe(text);
  });

  it('rejects fractional minor units', () => {
    expect(() => formatMinor(10.5)).toThrow();
  });
});

describe('formatMoney', () => {
  it('adds the currency symbol', () => {
    expect(formatMoney(720000, 'GEL')).toBe('7,200.00 ₾');
    expect(formatMoney(150, 'USD')).toBe('1.50 $');
    expect(formatMoney(150, 'EUR')).toBe('1.50 €');
  });
});

describe('parseMoney', () => {
  it.each([
    ['0', 0],
    ['900', 90000],
    ['900.5', 90050],
    ['900.05', 90005],
    ['7,200.00', 720000],
    ['1 000 000', 100000000],
    ['-12.30', -1230],
    ['0.29', 29],
    ['1.15', 115],
  ])('%s -> %i', (text, minor) => {
    expect(parseMoney(text)).toBe(minor);
  });

  it.each(['', 'abc', '1.234', '1.2.3', '12,5a', '.5'])('rejects %j', (text) => {
    expect(parseMoney(text)).toBeNull();
  });

  it('round-trips with formatMinor', () => {
    for (const minor of [0, 1, 99, 100, 610169, 109831, 720000]) {
      expect(parseMoney(formatMinor(minor))).toBe(minor);
    }
  });
});
