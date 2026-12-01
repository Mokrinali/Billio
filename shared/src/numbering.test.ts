import { describe, expect, it } from 'vitest';
import { effectiveNextNumber, formatDocNumber, previewNextNumber, type NumberingSettings } from './numbering.ts';

const base: NumberingSettings = {
  prefix: 'INV-2026-',
  nextNumber: 132,
  digits: 4,
  yearlyReset: false,
  lastResetYear: 2026,
};

describe('formatDocNumber', () => {
  it.each([
    ['INV-', 1, 4, 'INV-0001'],
    ['INV-', 132, 4, 'INV-0132'],
    ['', 7, 1, '7'],
    ['', 132, 1, '132'],
    ['A/', 12345, 3, 'A/12345'],
    ['INV-2026-', 9, 2, 'INV-2026-09'],
  ])('%j + %i (%i digits) -> %s', (prefix, number, digits, expected) => {
    expect(formatDocNumber(prefix, number, digits)).toBe(expected);
  });
});

describe('year placeholder', () => {
  it('replaces {YYYY} with the year', () => {
    expect(formatDocNumber('INV-{YYYY}-', 7, 4, 2026)).toBe('INV-2026-0007');
    expect(formatDocNumber('{YYYY}/', 12, 3, 2027)).toBe('2027/012');
  });

  it('leaves the prefix as written when no year is given', () => {
    expect(formatDocNumber('INV-{YYYY}-', 7, 4)).toBe('INV-{YYYY}-0007');
  });

  it('shows the new year and number 1 after a yearly reset', () => {
    const settings: NumberingSettings = { ...base, prefix: 'INV-{YYYY}-', yearlyReset: true };
    expect(previewNextNumber(settings, new Date(2026, 11, 31))).toBe('INV-2026-0132');
    expect(previewNextNumber(settings, new Date(2027, 0, 1))).toBe('INV-2027-0001');
  });
});

describe('effectiveNextNumber', () => {
  it('keeps counting when yearly reset is off', () => {
    expect(effectiveNextNumber(base, 2027)).toBe(132);
  });

  it('keeps counting within the same year', () => {
    expect(effectiveNextNumber({ ...base, yearlyReset: true }, 2026)).toBe(132);
  });

  it('starts from 1 in a new year when yearly reset is on', () => {
    expect(effectiveNextNumber({ ...base, yearlyReset: true }, 2027)).toBe(1);
  });

  it('does not reset when the reset year is unknown', () => {
    expect(effectiveNextNumber({ ...base, yearlyReset: true, lastResetYear: null }, 2027)).toBe(132);
  });
});

describe('previewNextNumber', () => {
  it('shows the next number as it will be printed', () => {
    expect(previewNextNumber(base, new Date(2026, 11, 1))).toBe('INV-2026-0132');
  });

  it('shows the reset number in a new year', () => {
    expect(previewNextNumber({ ...base, yearlyReset: true }, new Date(2027, 0, 1))).toBe('INV-2026-0001');
  });
});
