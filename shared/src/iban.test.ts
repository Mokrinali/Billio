import { describe, expect, it } from 'vitest';
import { formatIban, isValidIban, normalizeIban } from './iban.ts';

describe('normalizeIban', () => {
  it('removes spaces and upper-cases', () => {
    expect(normalizeIban(' ge29 nb00 0000 0101 9049 17 ')).toBe('GE29NB0000000101904917');
  });
});

describe('isValidIban', () => {
  it.each([
    'GE29NB0000000101904917', // Georgia, standard example
    'GE29 NB00 0000 0101 9049 17',
    'ge29nb0000000101904917',
    'DE89370400440532013000', // Germany
    'GB82WEST12345698765432', // United Kingdom
  ])('accepts %s', (iban) => {
    expect(isValidIban(iban)).toBe(true);
  });

  it.each([
    ['', 'empty'],
    ['GE28NB0000000101904917', 'wrong check digits'],
    ['GE29NB000000010190491', 'too short for Georgia'],
    ['GE29NB00000001019049177', 'too long for Georgia'],
    ['GE29NB00000001019049I7', 'changed character'],
    ['1234', 'not an IBAN'],
  ])('rejects %s (%s)', (iban) => {
    expect(isValidIban(iban)).toBe(false);
  });
});

describe('formatIban', () => {
  it('groups by four', () => {
    expect(formatIban('GE29NB0000000101904917')).toBe('GE29 NB00 0000 0101 9049 17');
  });
});
