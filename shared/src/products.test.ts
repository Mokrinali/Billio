import { describe, expect, it } from 'vitest';
import { guessImportMapping, parseCurrency, parsePrice, parseProductRow, parseVatMode } from './products.ts';

describe('parsePrice', () => {
  it.each([
    [900, 90000],
    [900.5, 90050],
    [0.29, 29],
    [1.15, 115],
    [0, 0],
    [10.333333, 1033],
    ['900', 90000],
    ['900.50', 90050],
    ['7,200.00', 720000],
    ['900,50', 90050],
    ['900,5', 90050],
    ['1 200', 120000],
    ['900 ₾', 90000],
    ['$12.99', 1299],
    ['1 200,00', 120000],
  ])('%j -> %i', (input, minor) => {
    expect(parsePrice(input)).toBe(minor);
  });

  it.each([null, undefined, '', '  '])('%j is empty', (input) => {
    expect(parsePrice(input)).toBeNull();
  });

  it.each(['abc', '-5', -5, '1.234', '9,99,9', Number.NaN, 1e12])('%j is invalid', (input) => {
    expect(parsePrice(input)).toBe('invalid');
  });
});

describe('parseCurrency', () => {
  it.each([
    ['GEL', 'GEL'],
    ['gel', 'GEL'],
    ['₾', 'GEL'],
    ['ლარი', 'GEL'],
    ['USD', 'USD'],
    ['$', 'USD'],
    ['დოლარი', 'USD'],
    ['EUR', 'EUR'],
    ['€', 'EUR'],
    ['ევრო', 'EUR'],
  ])('%j -> %s', (input, currency) => {
    expect(parseCurrency(input)).toBe(currency);
  });

  it('empty is null, unknown is invalid', () => {
    expect(parseCurrency('')).toBeNull();
    expect(parseCurrency('GBP')).toBe('invalid');
  });
});

describe('parseVatMode', () => {
  it.each([
    ['INCLUDED', 'INCLUDED'],
    ['ფასი მოიცავს დღგ-ს', 'INCLUDED'],
    ['დღგ-ს ჩათვლით', 'INCLUDED'],
    ['18%', 'INCLUDED'],
    ['დღგ ემატება ფასს', 'ADDED'],
    ['ემატება', 'ADDED'],
    ['დღგ-ს არგადამხდელი', 'NONE'],
    ['დღგ-ს გარეშე', 'NONE'],
    ['არა', 'NONE'],
    ['none', 'NONE'],
  ])('%j -> %s', (input, mode) => {
    expect(parseVatMode(input)).toBe(mode);
  });

  it('empty is null, unknown is invalid', () => {
    expect(parseVatMode(null)).toBeNull();
    expect(parseVatMode('რაღაც')).toBe('invalid');
  });
});

describe('parseProductRow', () => {
  const defaults = { currency: 'GEL', vatMode: 'INCLUDED' } as const;

  it('reads a full row', () => {
    expect(
      parseProductRow(
        { name: ' კონსულტაცია ', unit: 'საათი', price: '150,00', currency: 'USD', vatMode: 'ემატება', note: 'ონლაინ' },
        defaults,
      ),
    ).toEqual({
      ok: true,
      value: { name: 'კონსულტაცია', unit: 'საათი', price: 15000, currency: 'USD', vatMode: 'ADDED', note: 'ონლაინ' },
    });
  });

  it('uses company defaults for empty currency and VAT mode', () => {
    const result = parseProductRow({ name: 'ცემენტი', price: 18 }, defaults);
    expect(result).toEqual({
      ok: true,
      value: { name: 'ცემენტი', unit: '', price: 1800, currency: 'GEL', vatMode: 'INCLUDED', note: '' },
    });
  });

  it('lists every problem in a row', () => {
    const result = parseProductRow({ name: '', price: 'ბევრი', currency: 'GBP', vatMode: '?' }, defaults);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(4);
      expect(result.errors.join(' ')).toContain('დასახელება ცარიელია');
      expect(result.errors.join(' ')).toContain('ბევრი');
      expect(result.errors.join(' ')).toContain('GBP');
    }
  });

  it('requires a price', () => {
    const result = parseProductRow({ name: 'X' }, defaults);
    expect(result).toEqual({ ok: false, errors: ['ფასი ცარიელია'] });
  });
});

describe('guessImportMapping', () => {
  it('recognises Billio export headers', () => {
    expect(guessImportMapping(['დასახელება', 'ერთეული', 'ფასი', 'ვალუტა', 'დღგ', 'შენიშვნა'])).toEqual({
      name: 0,
      unit: 1,
      price: 2,
      currency: 3,
      vatMode: 4,
      note: 5,
    });
  });

  it('recognises English headers in any order and skips unknown columns', () => {
    expect(guessImportMapping(['Code', 'Price', 'Product name', 'Unit'])).toEqual({ price: 1, name: 2, unit: 3 });
  });
});

describe('parsePrice from Excel numbers', () => {
  it('rounds half up despite floating point (1.005 -> 1.01)', () => {
    expect(parsePrice(1.005)).toBe(101);
    expect(parsePrice(0.285)).toBe(29);
    expect(parsePrice(12.3000000001)).toBe(1230);
  });

  it('refuses a price the database cannot hold', () => {
    expect(parsePrice(21_474_836.47)).toBe(2_147_483_647);
    expect(parsePrice(21_474_836.48)).toBe('invalid');
  });
});

describe('import details found in the second review', () => {
  it('"does not include VAT" is not read as included', () => {
    expect(parseVatMode('ფასი არ მოიცავს დღგ-ს')).toBe('invalid');
    expect(parseVatMode('not included')).toBe('invalid');
    expect(parseVatMode('ფასი მოიცავს დღგ-ს')).toBe('INCLUDED');
  });

  it('"unit price" is the price column, not the unit', () => {
    expect(guessImportMapping(['დასახელება', 'ერთეულის ფასი', 'ვალუტა'])).toEqual({ name: 0, price: 1, currency: 2 });
    expect(guessImportMapping(['Name', 'Unit price', 'Unit'])).toEqual({ name: 0, price: 1, unit: 2 });
  });
});
