import { describe, expect, it } from 'vitest';
import { normalizeTaxId, taxIdError, taxIdKind } from './taxId.ts';

describe('taxIdError', () => {
  it.each(['404988554', '01001012345', ' 404 988 554 ', '000000000'])('accepts %j', (code) => {
    expect(taxIdError(code)).toBeNull();
  });

  it.each([
    ['', 'სავალდებულოა'],
    ['   ', 'სავალდებულოა'],
    ['40498855', '9 ციფრი'],
    ['4049885541', '9 ციფრი'],
    ['010010123456', '9 ციფრი'],
    ['40498855A', 'მხოლოდ ციფრებს'],
    ['404-988-554', 'მხოლოდ ციფრებს'],
    ['GE404988554', 'მხოლოდ ციფრებს'],
  ])('rejects %j', (code, message) => {
    expect(taxIdError(code)).toContain(message);
  });

  it('tells the current length', () => {
    expect(taxIdError('12345')).toContain('ახლა არის 5');
  });
});

describe('taxIdKind', () => {
  it('detects legal entities and persons', () => {
    expect(taxIdKind('404988554')).toBe('legal');
    expect(taxIdKind('01001012345')).toBe('person');
    expect(taxIdKind('1234')).toBeNull();
  });
});

describe('normalizeTaxId', () => {
  it('removes spaces', () => {
    expect(normalizeTaxId(' 404 988 554 ')).toBe('404988554');
  });
});
