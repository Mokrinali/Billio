import { describe, expect, it } from 'vitest';
import {
  calculateInvoice,
  calculateLine,
  formatPercent,
  formatQuantity,
  mulDivRound,
  parsePercent,
  parseQuantity,
  type Discount,
  type LineInput,
} from './invoiceMath.ts';

const none: Discount = { type: null, value: 0 };
const line = (quantity: number, unitPrice: number, discount: Discount = none): LineInput => ({
  quantity: quantity * 1000,
  unitPrice,
  discount,
});

/** Checks that the parts always add up exactly. */
function expectConsistent(totals: ReturnType<typeof calculateInvoice>, vatMode: string) {
  expect(totals.subtotal).toBe(totals.lines.reduce((sum, l) => sum + l.total, 0));
  for (const l of totals.lines) expect(l.total).toBe(l.gross - l.discount);
  expect(totals.net + totals.vat).toBe(totals.total);
  if (vatMode === 'ADDED') expect(totals.net).toBe(totals.subtotal - totals.discount);
  else expect(totals.total).toBe(totals.subtotal - totals.discount);
  if (vatMode === 'NONE') expect(totals.vat).toBe(0);
}

describe('mulDivRound', () => {
  it('rounds half up', () => {
    expect(mulDivRound(1, 1, 2)).toBe(1);
    expect(mulDivRound(1, 1, 3)).toBe(0);
    expect(mulDivRound(2, 1, 3)).toBe(1);
    expect(mulDivRound(720000, 10000, 11800)).toBe(610169);
  });

  it('stays exact where floating point would not', () => {
    // 123456789 × 987654321 = 121932631112635269, beyond what a float holds exactly
    expect(mulDivRound(123_456_789, 987_654_321, 1000)).toBe(121_932_631_112_635);
  });

  it('refuses results too large to handle', () => {
    expect(() => mulDivRound(999_999_999_000, 99_999_999_999, 1000)).toThrow('ძალიან დიდია');
  });
});

describe('the example from the requirements', () => {
  it('8 × 900.00 ₾ with VAT included = 7,200.00; net 6,101.69; VAT 1,098.31', () => {
    const totals = calculateInvoice([line(8, 90000)], 'INCLUDED', none);
    expect(totals).toMatchObject({ subtotal: 720000, discount: 0, net: 610169, vat: 109831, total: 720000 });
    expectConsistent(totals, 'INCLUDED');
  });
});

describe('VAT included (price contains VAT)', () => {
  it('without discount', () => {
    const totals = calculateInvoice([line(8, 90000), line(3, 1999), line(1, 1)], 'INCLUDED', none);
    expect(totals.subtotal).toBe(720000 + 5997 + 1);
    expect(totals.total).toBe(725998);
    expect(totals.net).toBe(615253); // 725998 / 1.18 = 615252.54
    expect(totals.vat).toBe(110745);
    expectConsistent(totals, 'INCLUDED');
  });

  it('with line and invoice discounts', () => {
    const totals = calculateInvoice(
      [line(8, 90000, { type: 'PERCENT', value: 1000 }), line(2, 5000, { type: 'AMOUNT', value: 1500 })],
      'INCLUDED',
      { type: 'PERCENT', value: 500 },
    );
    expect(totals.lines[0]).toEqual({ gross: 720000, discount: 72000, total: 648000 });
    expect(totals.lines[1]).toEqual({ gross: 10000, discount: 1500, total: 8500 });
    expect(totals.subtotal).toBe(656500);
    expect(totals.discount).toBe(32825);
    expect(totals.total).toBe(623675);
    expect(totals.net).toBe(528538); // 623675 / 1.18 = 528538.14
    expect(totals.vat).toBe(95137);
    expectConsistent(totals, 'INCLUDED');
  });
});

describe('VAT added (price without VAT)', () => {
  it('without discount', () => {
    const totals = calculateInvoice([line(8, 90000)], 'ADDED', none);
    expect(totals).toMatchObject({ subtotal: 720000, net: 720000, vat: 129600, total: 849600 });
    expectConsistent(totals, 'ADDED');
  });

  it('with line and invoice discounts', () => {
    const totals = calculateInvoice(
      [line(3, 3333, { type: 'PERCENT', value: 333 }), line(1, 10000)],
      'ADDED',
      { type: 'AMOUNT', value: 1000 },
    );
    expect(totals.lines[0]).toEqual({ gross: 9999, discount: 333, total: 9666 }); // 9999 × 3.33% = 332.97
    expect(totals.subtotal).toBe(19666);
    expect(totals.discount).toBe(1000);
    expect(totals.net).toBe(18666);
    expect(totals.vat).toBe(3360); // 18666 × 18% = 3359.88
    expect(totals.total).toBe(22026);
    expectConsistent(totals, 'ADDED');
  });
});

describe('no VAT', () => {
  it('without discount', () => {
    const totals = calculateInvoice([line(8, 90000), line(1, 50)], 'NONE', none);
    expect(totals).toMatchObject({ subtotal: 720050, net: 720050, vat: 0, total: 720050 });
    expectConsistent(totals, 'NONE');
  });

  it('with line and invoice discounts', () => {
    const totals = calculateInvoice(
      [line(10, 1000, { type: 'AMOUNT', value: 1000 }), line(1, 5000)],
      'NONE',
      { type: 'PERCENT', value: 10000 },
    );
    expect(totals.subtotal).toBe(14000);
    expect(totals.discount).toBe(14000);
    expect(totals.total).toBe(0);
    expectConsistent(totals, 'NONE');
  });
});

describe('rounding never drifts', () => {
  it('holds for many awkward combinations', () => {
    const prices = [1, 7, 33, 99, 101, 1999, 3333, 90000, 123457];
    const quantities = [1, 1.5, 2.333, 3, 7.125, 13];
    const discounts: Discount[] = [none, { type: 'PERCENT', value: 333 }, { type: 'PERCENT', value: 1250 }, { type: 'AMOUNT', value: 1 }];
    for (const vatMode of ['INCLUDED', 'ADDED', 'NONE'] as const) {
      for (const invoiceDiscount of discounts) {
        const lines = prices.map((price, i) => ({
          quantity: Math.round(quantities[i % quantities.length]! * 1000),
          unitPrice: price,
          discount: discounts[i % discounts.length]!.type === 'AMOUNT' ? { type: 'AMOUNT' as const, value: 1 } : discounts[i % discounts.length]!,
        }));
        expectConsistent(calculateInvoice(lines, vatMode, invoiceDiscount), vatMode);
      }
    }
  });
});

describe('lines', () => {
  it('rounds the amount after a percentage discount, the way a reader checks it', () => {
    // 5 × 12.50 = 62.50; 62.50 × 95% = 59.375 → 59.38 (not 62.50 − 3.13 = 59.37)
    expect(calculateLine({ quantity: 5000, unitPrice: 1250, discount: { type: 'PERCENT', value: 500 } })).toEqual({
      gross: 6250,
      discount: 312,
      total: 5938,
    });
    expect(calculateInvoice([line(1, 6250)], 'NONE', { type: 'PERCENT', value: 500 }).total).toBe(5938);
  });

  it('handles fractional quantities', () => {
    expect(calculateLine({ quantity: 2500, unitPrice: 1999, discount: none })).toEqual({ gross: 4998, discount: 0, total: 4998 });
    expect(calculateLine({ quantity: 333, unitPrice: 100, discount: none }).gross).toBe(33);
  });

  it('refuses discounts above the amount or above 100%', () => {
    expect(() => calculateLine(line(1, 100, { type: 'AMOUNT', value: 101 }))).toThrow('თანხაზე მეტია');
    expect(() => calculateLine(line(1, 100, { type: 'PERCENT', value: 10001 }))).toThrow('100%');
    expect(() => calculateInvoice([line(1, 100)], 'NONE', { type: 'AMOUNT', value: 200 })).toThrow('თანხაზე მეტია');
  });

  it('an empty invoice is all zeros', () => {
    expect(calculateInvoice([], 'INCLUDED', none)).toEqual({ lines: [], subtotal: 0, discount: 0, net: 0, vat: 0, total: 0 });
  });
});

describe('parsing', () => {
  it.each([
    ['8', 8000],
    ['2.5', 2500],
    ['2,5', 2500],
    ['0.125', 125],
    ['1 000', 1000000],
  ])('quantity %j -> %i', (input, value) => {
    expect(parseQuantity(input)).toBe(value);
  });

  it.each(['abc', '1.2345', '-1', '1,2,3'])('quantity %j is invalid', (input) => {
    expect(parseQuantity(input)).toBe('invalid');
  });

  it('formats quantities', () => {
    expect(formatQuantity(8000)).toBe('8');
    expect(formatQuantity(2500)).toBe('2.5');
    expect(formatQuantity(125)).toBe('0.125');
  });

  it.each([
    ['10', 1000],
    ['12.5', 1250],
    ['12,5%', 1250],
    ['100', 10000],
    ['0.01', 1],
  ])('percent %j -> %i bp', (input, value) => {
    expect(parsePercent(input)).toBe(value);
  });

  it.each(['101', 'x', '1.234', '-5'])('percent %j is invalid', (input) => {
    expect(parsePercent(input)).toBe('invalid');
  });

  it('formats percents', () => {
    expect(formatPercent(1250)).toBe('12.5');
    expect(formatPercent(1000)).toBe('10');
    expect(formatPercent(333)).toBe('3.33');
  });
});
