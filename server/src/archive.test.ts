import {
  addDaysIso,
  toIsoDate,
  type CompanyDto,
  type CustomerDto,
  type InvoiceDto,
  type InvoiceInput,
  type InvoiceListItem,
  type InvoiceSummary,
  type PaymentDto,
} from '@billio/shared';
import ExcelJS from 'exceljs';
import { beforeAll, describe, expect, it } from 'vitest';
import { useTestApi } from './test/helpers.ts';

const { call, state } = useTestApi();

const today = toIsoDate(new Date());
const yesterday = addDaysIso(today, -1);
const display = (iso: string) => iso.split('-').reverse().join('.');

let companyId: number;
let alfa: CustomerDto;
let beta: CustomerDto;

beforeAll(async () => {
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'არქივის კომპანია' })).body.id;
  alfa = (await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'შპს ალფა', taxId: '100000001' })).body;
  beta = (await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'Beta LLC', taxId: '100000002' })).body;
});

function body(overrides: Partial<InvoiceInput> & { amount?: number } = {}): InvoiceInput {
  const { amount = 10000, ...rest } = overrides;
  return {
    status: 'SENT',
    number: null,
    date: today,
    dueDate: addDaysIso(today, 10),
    customerId: alfa.id,
    bankAccountId: null,
    currency: 'GEL',
    vatMode: 'NONE',
    language: 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: '',
    deliveryTerms: '',
    note: '',
    items: [{ productId: null, name: 'მომსახურება', unit: '', quantity: 1000, unitPrice: amount, discountType: null, discountValue: 0 }],
    ...rest,
  };
}

const create = async (overrides: Parameters<typeof body>[0] = {}) =>
  (await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, body(overrides))).body;
const list = async (query = '') => (await call<InvoiceListItem[]>('GET', `/companies/${companyId}/invoices${query}`)).body;
const row = async (id: number) => (await list()).find((item) => item.id === id)!;
const pay = (id: number, amount: number, date = today) => call<InvoiceDto>('POST', `/invoices/${id}/payments`, { date, amount });

describe('overdue and paid (the block check)', () => {
  it('an invoice due yesterday shows as overdue; after the payment it is paid', async () => {
    const invoice = await create({ date: addDaysIso(today, -5), dueDate: yesterday, amount: 50000 });
    expect(invoice.displayStatus).toBe('OVERDUE');
    expect(await row(invoice.id)).toMatchObject({ displayStatus: 'OVERDUE', remaining: 50000, paid: 0 });

    const paid = await pay(invoice.id, 50000);
    expect(paid.status).toBe(201);
    expect(paid.body).toMatchObject({ status: 'PAID', displayStatus: 'PAID', paid: 50000 });
    expect(await row(invoice.id)).toMatchObject({ displayStatus: 'PAID', remaining: 0 });
  });

  it('is not overdue on the due day itself', async () => {
    const invoice = await create({ dueDate: today });
    expect(invoice.displayStatus).toBe('SENT');
  });
});

describe('payments', () => {
  it('records partial payments, shows what is left, and becomes paid when covered', async () => {
    const invoice = await create({ date: addDaysIso(today, -20), dueDate: addDaysIso(today, -3), amount: 30000 });
    const first = await pay(invoice.id, 10000, addDaysIso(today, -2));
    expect(first.body).toMatchObject({ displayStatus: 'OVERDUE', paid: 10000 });
    expect((await row(invoice.id)).remaining).toBe(20000);

    const second = await pay(invoice.id, 20000);
    expect(second.body.displayStatus).toBe('PAID');

    const payments = (await call<PaymentDto[]>('GET', `/invoices/${invoice.id}/payments`)).body;
    expect(payments.map((p) => [p.date, p.amount])).toEqual([
      [addDaysIso(today, -2), 10000],
      [today, 20000],
    ]);

    // Removing a payment makes it unpaid (and overdue) again.
    const afterDelete = await call<InvoiceDto>('DELETE', `/payments/${payments[1]!.id}`);
    expect(afterDelete.body).toMatchObject({ status: 'SENT', displayStatus: 'OVERDUE', paid: 10000 });
  });

  it('refuses paying more than is left, zero, and payments on drafts', async () => {
    const invoice = await create({ amount: 10000 });
    const tooMuch = await call<{ field: string; error: string }>('POST', `/invoices/${invoice.id}/payments`, { date: today, amount: 10001 });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.error).toContain('100.00');
    expect((await call('POST', `/invoices/${invoice.id}/payments`, { date: today, amount: 0 })).status).toBe(400);
    expect((await call('POST', `/invoices/${invoice.id}/payments`, { date: '2026-02-30', amount: 1 })).status).toBe(400);

    const draft = await create({ status: 'DRAFT' });
    expect((await call('POST', `/invoices/${draft.id}/payments`, { date: today, amount: 100 })).status).toBe(409);
  });
});

describe('manual status', () => {
  it('can mark paid and back, but not return a paid-by-payments invoice or one with payments to draft', async () => {
    const invoice = await create();
    const paid = await call<InvoiceDto>('PATCH', `/invoices/${invoice.id}/status`, { status: 'PAID' });
    expect(paid.body.displayStatus).toBe('PAID');
    const back = await call<InvoiceDto>('PATCH', `/invoices/${invoice.id}/status`, { status: 'SENT' });
    expect(back.body.displayStatus).toBe('SENT');
    const draft = await call<InvoiceDto>('PATCH', `/invoices/${invoice.id}/status`, { status: 'DRAFT' });
    expect(draft.body.displayStatus).toBe('DRAFT');

    const withPayment = await create({ amount: 10000 });
    await pay(withPayment.id, 4000);
    expect((await call('PATCH', `/invoices/${withPayment.id}/status`, { status: 'DRAFT' })).status).toBe(409);
    await pay(withPayment.id, 6000);
    expect((await call('PATCH', `/invoices/${withPayment.id}/status`, { status: 'SENT' })).status).toBe(409);
    expect((await call('PATCH', `/invoices/${withPayment.id}/status`, { status: 'OVERDUE' })).status).toBe(400);
  });

  it('an incomplete draft cannot be marked sent', async () => {
    const draft = await create({ status: 'DRAFT', customerId: null, items: [] });
    expect((await call('PATCH', `/invoices/${draft.id}/status`, { status: 'SENT' })).status).toBe(409);
  });

  it('saving a paid invoice keeps it paid; a total below the payments is refused', async () => {
    const invoice = await create({ amount: 10000 });
    await pay(invoice.id, 10000);
    const saved = await call<InvoiceDto>('PUT', `/invoices/${invoice.id}`, body({ amount: 10000, note: 'შესწორება' }));
    expect(saved.body).toMatchObject({ status: 'PAID', note: 'შესწორება' });
    const lower = await call('PUT', `/invoices/${invoice.id}`, body({ amount: 5000 }));
    expect(lower.status).toBe(409);
    const draft = await call('PUT', `/invoices/${invoice.id}`, body({ status: 'DRAFT' }));
    expect(draft.status).toBe(409);
  });
});

describe('list, search, filters, sorting', () => {
  let ids: Record<string, number>;

  beforeAll(async () => {
    ids = {
      dec: (await create({ number: 'ARCH-1', date: '2026-01-15', dueDate: '2026-01-20', customerId: alfa.id, amount: 70000 })).id,
      usd: (await create({ number: 'ARCH-2', date: '2026-02-10', dueDate: null, customerId: beta.id, currency: 'USD', amount: 12345 })).id,
      draft: (await create({ number: 'ARCH-3', date: '2026-03-05', status: 'DRAFT', customerId: beta.id, amount: 500 })).id,
    };
  });

  it('searches by number, customer and date', async () => {
    expect((await list('?q=ARCH-2')).map((i) => i.id)).toEqual([ids.usd]);
    expect((await list('?q=beta')).map((i) => i.id).sort()).toEqual([ids.usd, ids.draft].sort());
    expect((await list(`?q=${encodeURIComponent('15.01.2026')}`)).map((i) => i.id)).toEqual([ids.dec]);
  });

  it('filters by status, date range and customer', async () => {
    expect((await list('?status=DRAFT')).every((i) => i.displayStatus === 'DRAFT')).toBe(true);
    expect((await list('?status=OVERDUE')).some((i) => i.id === ids.dec)).toBe(true);
    expect((await list('?from=2026-02-01&to=2026-03-31')).map((i) => i.id).sort()).toEqual([ids.usd, ids.draft].sort());
    expect((await list(`?customerId=${beta.id}`)).every((i) => i.customerName === 'Beta LLC')).toBe(true);
    expect((await call('GET', `/companies/${companyId}/invoices?from=2026-13-01`)).status).toBe(400);
  });

  it('sorts by any column, newest first by default', async () => {
    const all = await list();
    expect(all.map((i) => i.date)).toEqual([...all.map((i) => i.date)].sort().reverse());
    const byTotal = await list('?sort=total&dir=asc');
    expect(byTotal.map((i) => i.total)).toEqual([...byTotal.map((i) => i.total)].sort((a, b) => a - b));
    const byNumber = (await list('?q=ARCH&sort=number&dir=asc')).map((i) => i.number);
    expect(byNumber).toEqual(['ARCH-1', 'ARCH-2', 'ARCH-3']);
    const byStatus = await list('?sort=status&dir=asc');
    expect(byStatus[0]!.displayStatus).toBe('OVERDUE');
  });
});

describe('summary cards', () => {
  it('counts this month, outstanding and overdue, keeping currencies apart', async () => {
    const other = (await call<CompanyDto>('POST', '/companies', { name: 'შეჯამება' })).body.id;
    const customer = (await call<CustomerDto>('POST', `/companies/${other}/customers`, { name: 'X', taxId: '200000001' })).body;
    const make = (overrides: Partial<InvoiceInput> & { amount?: number }) =>
      call<InvoiceDto>('POST', `/companies/${other}/invoices`, body({ customerId: customer.id, ...overrides }));

    await make({ amount: 10000 }); // this month, outstanding
    await make({ amount: 5000, currency: 'USD' }); // this month, outstanding (USD)
    const late = (await make({ date: addDaysIso(today, -40), dueDate: addDaysIso(today, -10), amount: 20000 })).body; // overdue
    await pay(late.id, 5000); // partly paid: 150.00 left
    await make({ status: 'DRAFT', amount: 99999 }); // drafts count nowhere
    const paidOne = (await make({ amount: 3000 })).body;
    await pay(paidOne.id, 3000); // this month, paid

    const summary = (await call<InvoiceSummary>('GET', `/companies/${other}/invoices/summary`)).body;
    const lateInThisMonth = late.date.slice(0, 7) === today.slice(0, 7);
    expect(summary.issuedThisMonth).toEqual({
      count: lateInThisMonth ? 4 : 3,
      totals: { GEL: 10000 + 3000 + (lateInThisMonth ? 20000 : 0), USD: 5000 },
    });
    expect(summary.outstanding).toEqual({ count: 3, totals: { GEL: 10000 + 15000, USD: 5000 } });
    expect(summary.overdue).toEqual({ count: 1, totals: { GEL: 15000 } });
  });
});

describe('delete', () => {
  it('hides the invoice and never reuses its number', async () => {
    const invoice = await create({ number: 'DEL-1' });
    expect((await call('DELETE', `/invoices/${invoice.id}`)).status).toBe(204);
    expect((await call('GET', `/invoices/${invoice.id}`)).status).toBe(404);
    expect((await list()).some((i) => i.id === invoice.id)).toBe(false);
    expect((await call('POST', `/companies/${companyId}/invoices`, body({ number: 'DEL-1' }))).status).toBe(409);
  });
});

describe('Excel register', () => {
  it('exports the filtered list with real dates and amounts', async () => {
    const response = await fetch(`${state.base}/companies/${companyId}/invoices/export.xlsx?q=ARCH`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toMatch(/Billio-invoices-\d{4}-\d{2}-\d{2}\.xlsx/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await response.arrayBuffer());
    const sheet = workbook.worksheets[0]!;
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      'ნომერი',
      'თარიღი',
      'გადახდის ვადა',
      'მყიდველი',
      'ვალუტა',
      'თანხა',
      'გადახდილი',
      'დარჩენილი',
      'სტატუსი',
    ]);
    expect(sheet.actualRowCount).toBe(4); // header + ARCH-1..3
    const rows = [2, 3, 4].map((n) => sheet.getRow(n));
    const arch1 = rows.find((r) => r.getCell(1).value === 'ARCH-1')!;
    expect(arch1.getCell(2).value).toEqual(new Date('2026-01-15T00:00:00.000Z'));
    expect(arch1.getCell(6).value).toBe(700);
    expect(arch1.getCell(9).value).toBe('ვადაგადაცილებული');
    expect(display('2026-01-15')).toBe('15.01.2026');
  });
});
