import { describe, expect, it } from 'vitest';
import { buildReport, monthLabel, monthsBetween, niceScale, presetPeriod, reportPeriodError, type ReportInvoice } from './reports.ts';

const TODAY = '2026-12-02';

function invoice(overrides: Partial<ReportInvoice> = {}): ReportInvoice {
  return {
    date: '2026-11-10',
    dueDate: null,
    status: 'SENT',
    currency: 'GEL',
    total: 10000,
    paid: 0,
    customerId: 1,
    customerName: 'შპს ალფა',
    items: [{ productId: 1, name: 'კონსულტაცია', unit: 'საათი', quantity: 2000, lineTotal: 10000 }],
    ...overrides,
  };
}

describe('monthsBetween', () => {
  it('lists every month the period touches, across years', () => {
    expect(monthsBetween('2026-11-15', '2027-01-02')).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(monthsBetween('2026-03-01', '2026-03-31')).toEqual(['2026-03']);
    expect(monthsBetween('2026-01-01', '2026-12-31')).toHaveLength(12);
  });
  it('labels months in Georgian', () => {
    expect(monthLabel('2026-03')).toBe('მარ');
    expect(monthLabel('2026-12', true)).toBe('დეკ 26');
  });
});

describe('buildReport', () => {
  it('keeps currencies apart and never adds them together', () => {
    const report = buildReport(
      [invoice({ total: 10000 }), invoice({ currency: 'USD', total: 5000 }), invoice({ currency: 'EUR', total: 700 })],
      '2026-01-01',
      TODAY,
      TODAY,
    );
    expect(report.currencies.map((c) => [c.currency, c.salesTotal])).toEqual([
      ['GEL', 10000],
      ['USD', 5000],
      ['EUR', 700],
    ]);
  });

  it('counts only non-draft invoices inside the period, both ends included', () => {
    const report = buildReport(
      [
        invoice({ date: '2026-01-01', total: 100 }),
        invoice({ date: '2026-06-30', total: 200 }),
        invoice({ date: '2025-12-31', total: 400 }),
        invoice({ date: '2026-07-01', total: 800 }),
        invoice({ date: '2026-03-01', total: 1600, status: 'DRAFT' }),
      ],
      '2026-01-01',
      '2026-06-30',
      TODAY,
    );
    expect(report.currencies[0]).toMatchObject({ salesTotal: 300, invoiceCount: 2 });
  });

  it('gives every month of the period, empty ones as zero', () => {
    const report = buildReport(
      [invoice({ date: '2026-01-05', total: 100 }), invoice({ date: '2026-01-20', total: 50 }), invoice({ date: '2026-03-02', total: 7 })],
      '2026-01-01',
      '2026-03-31',
      TODAY,
    );
    expect(report.currencies[0]!.months).toEqual([
      { month: '2026-01', total: 150, count: 2 },
      { month: '2026-02', total: 0, count: 0 },
      { month: '2026-03', total: 7, count: 1 },
    ]);
  });

  it('sums unpaid amounts by customer: partial payments count, paid invoices do not', () => {
    const report = buildReport(
      [
        invoice({ customerId: 1, customerName: 'ალფა', total: 10000, paid: 4000 }),
        invoice({ customerId: 1, customerName: 'ალფა', total: 3000 }),
        invoice({ customerId: 2, customerName: 'ბეტა', total: 9000, status: 'PAID' }),
        invoice({ customerId: 3, customerName: 'გამა', total: 20000, dueDate: '2026-11-20' }),
      ],
      '2026-01-01',
      TODAY,
      TODAY,
    );
    const gel = report.currencies[0]!;
    expect(gel.unpaidByCustomer).toEqual([
      { customerId: 3, name: 'გამა', total: 20000, count: 1 },
      { customerId: 1, name: 'ალფა', total: 9000, count: 2 },
    ]);
    expect(gel.unpaidTotal).toBe(29000);
    expect(gel.paidTotal).toBe(42000 - 29000);
  });

  it('ranks the top 10 customers and products by amount', () => {
    const invoices = Array.from({ length: 12 }, (_, index) =>
      invoice({
        customerId: index + 1,
        customerName: `მყიდველი ${index + 1}`,
        total: (index + 1) * 100,
        items: [{ productId: index + 1, name: `პროდუქტი ${index + 1}`, unit: 'ცალი', quantity: 1000, lineTotal: (index + 1) * 100 }],
      }),
    );
    const gel = buildReport(invoices, '2026-01-01', TODAY, TODAY).currencies[0]!;
    expect(gel.topCustomers).toHaveLength(10);
    expect(gel.topCustomers[0]).toMatchObject({ name: 'მყიდველი 12', total: 1200 });
    expect(gel.topCustomers.at(-1)).toMatchObject({ name: 'მყიდველი 3' });
    expect(gel.topProducts).toHaveLength(10);
    expect(gel.topProducts[0]).toMatchObject({ name: 'პროდუქტი 12', total: 1200, quantity: 1000 });
  });

  it('adds up a product over invoices; typed lines group by name and unit', () => {
    const gel = buildReport(
      [
        invoice({ items: [{ productId: 5, name: 'ცემენტი', unit: 'კგ', quantity: 1500, lineTotal: 300 }] }),
        invoice({ items: [{ productId: 5, name: 'ცემენტი M400', unit: 'კგ', quantity: 500, lineTotal: 100 }] }),
        invoice({
          items: [
            { productId: null, name: 'მიტანა', unit: 'სერვისი', quantity: 1000, lineTotal: 50 },
            { productId: null, name: ' მიტანა ', unit: 'სერვისი', quantity: 1000, lineTotal: 50 },
          ],
        }),
      ],
      '2026-01-01',
      TODAY,
      TODAY,
    ).currencies[0]!;
    expect(gel.topProducts).toEqual([
      { productId: 5, name: 'ცემენტი', unit: 'კგ', quantity: 2000, total: 400 },
      { productId: null, name: 'მიტანა', unit: 'სერვისი', quantity: 2000, total: 100 },
    ]);
  });

  it('a customer with the same id but a renamed card stays one row', () => {
    const gel = buildReport(
      [invoice({ customerId: 7, customerName: 'ძველი სახელი' }), invoice({ customerId: 7, customerName: 'ახალი სახელი' })],
      '2026-01-01',
      TODAY,
      TODAY,
    ).currencies[0]!;
    expect(gel.topCustomers).toHaveLength(1);
    expect(gel.topCustomers[0]!.count).toBe(2);
  });

  it('an empty period has no currencies', () => {
    expect(buildReport([], '2026-01-01', TODAY, TODAY).currencies).toEqual([]);
  });
});

describe('niceScale', () => {
  it('rounds the top up and spaces gridlines evenly', () => {
    expect(niceScale(720000)).toEqual({ max: 800000, ticks: [0, 200000, 400000, 600000, 800000] });
    expect(niceScale(95)).toEqual({ max: 100, ticks: [0, 25, 50, 75, 100] });
    expect(niceScale(0).max).toBe(100);
    const { max, ticks } = niceScale(123456);
    expect(max).toBeGreaterThanOrEqual(123456);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBe(max);
  });
});

describe('periods', () => {
  it('quick choices relative to today', () => {
    expect(presetPeriod('thisMonth', TODAY)).toEqual({ from: '2026-12-01', to: TODAY });
    expect(presetPeriod('thisYear', TODAY)).toEqual({ from: '2026-01-01', to: TODAY });
    expect(presetPeriod('lastYear', TODAY)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(presetPeriod('last12', TODAY)).toEqual({ from: '2026-01-01', to: TODAY });
    expect(presetPeriod('last12', '2026-03-15')).toEqual({ from: '2025-04-01', to: '2026-03-15' });
  });
  it('rejects a reversed or too long period', () => {
    expect(reportPeriodError('2026-02-01', '2026-01-01')).toContain('დასაწყისი');
    expect(reportPeriodError('2020-01-01', '2026-12-31')).toContain('60');
    expect(reportPeriodError('2026-01-01', '2026-12-31')).toBeNull();
  });
});

describe('chart scale for very small totals', () => {
  it('has no repeated ticks', async () => {
    const { niceScale } = await import('./reports.ts');
    const { ticks } = niceScale(1);
    expect(new Set(ticks).size).toBe(ticks.length);
  });
});
