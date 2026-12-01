import {
  calculateInvoice,
  type BankAccountDto,
  type CompanyDto,
  type CustomerDto,
  type InvoiceDto,
  type InvoiceInput,
  type NumberingDto,
  type ProductDto,
  type TermTemplateDto,
} from '@billio/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from './db.ts';
import { useTestApi } from './test/helpers.ts';

const { call } = useTestApi();

let companyId: number;
let customer: CustomerDto;
let bank: BankAccountDto;
let product: ProductDto;
let otherCompanyId: number;

beforeAll(async () => {
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'შპს გამყიდველი' })).body.id;
  otherCompanyId = (await call<CompanyDto>('POST', '/companies', { name: 'სხვა' })).body.id;
  customer = (
    await call<CustomerDto>('POST', `/companies/${companyId}/customers`, {
      name: 'შპს ტოიოტა ცენტრი თეგეტა',
      taxId: '405006461',
      address: 'თბილისი',
    })
  ).body;
  bank = (
    await call<BankAccountDto>('POST', `/companies/${companyId}/bank-accounts`, {
      bankName: 'სს თიბისი ბანკი',
      bankCode: 'TBCBGE22',
      iban: 'GE29NB0000000101904917',
    })
  ).body;
  product = (
    await call<ProductDto>('POST', `/companies/${companyId}/products`, {
      name: 'MP90 ECO XTREME 5 L',
      unit: 'ცალი',
      price: 90000,
      currency: 'GEL',
      vatMode: 'INCLUDED',
    })
  ).body;
});

function invoice(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    status: 'SENT',
    number: null,
    date: '2026-12-01',
    dueDate: '2026-12-11',
    customerId: customer.id,
    bankAccountId: bank.id,
    currency: 'GEL',
    vatMode: 'INCLUDED',
    language: 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: '100% ავანსი',
    deliveryTerms: '',
    note: '',
    items: [
      {
        productId: product.id,
        name: 'MP90 ECO XTREME 5 L',
        unit: 'ცალი',
        quantity: 8000,
        unitPrice: 90000,
        discountType: null,
        discountValue: 0,
      },
    ],
    ...overrides,
  };
}

const create = (body: InvoiceInput, company = companyId) => call<InvoiceDto>('POST', `/companies/${company}/invoices`, body);
const nextNumber = async () => (await call<{ number: string }>('GET', `/companies/${companyId}/invoices/next-number`)).body.number;

describe('numbering', () => {
  it('shows the next number without reserving it', async () => {
    expect(await nextNumber()).toBe('INV-0001');
    expect(await nextNumber()).toBe('INV-0001');
    const numbering = await call<NumberingDto>('GET', `/companies/${companyId}/numbering`);
    expect(numbering.body.nextNumber).toBe(1);
  });

  it('reserves the number when saving', async () => {
    const first = await create(invoice());
    expect(first.status).toBe(201);
    expect(first.body.number).toBe('INV-0001');
    const second = await create(invoice());
    expect(second.body.number).toBe('INV-0002');
    expect(await nextNumber()).toBe('INV-0003');
  });

  it('gives every invoice its own number when many are saved at once', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => create(invoice())));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const numbers = results.map((r) => r.body.number).sort();
    expect(new Set(numbers).size).toBe(10);
    expect(numbers[0]).toBe('INV-0003');
    expect(numbers[9]).toBe('INV-0012');
  });

  it('accepts a number typed by hand, but not one already used', async () => {
    const manual = await create(invoice({ number: 'სპეც-1' }));
    expect(manual.body.number).toBe('სპეც-1');
    expect(await nextNumber()).toBe('INV-0013');

    const duplicate = await call<{ field: string; error: string }>('POST', `/companies/${companyId}/invoices`, invoice({ number: 'INV-0001' }));
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.field).toBe('number');
  });

  it('typing the next number by hand moves the counter on', async () => {
    const typed = await create(invoice({ number: 'INV-0013' }));
    expect(typed.body.number).toBe('INV-0013');
    expect(await nextNumber()).toBe('INV-0014');
  });

  it('skips numbers already taken by hand', async () => {
    await create(invoice({ number: 'INV-0015' }));
    expect((await create(invoice())).body.number).toBe('INV-0014');
    expect((await create(invoice())).body.number).toBe('INV-0016');
  });

  it('never reuses the number of a deleted invoice', async () => {
    const victim = await create(invoice());
    await prisma.invoice.update({ where: { id: victim.body.id }, data: { deletedAt: new Date() } });
    expect((await call('GET', `/invoices/${victim.body.id}`)).status).toBe(404);
    const again = await call('POST', `/companies/${companyId}/invoices`, invoice({ number: victim.body.number }));
    expect(again.status).toBe(409);
    expect((await create(invoice())).body.number).not.toBe(victim.body.number);
  });

  it('numbers each company separately', async () => {
    const other = await call<CustomerDto>('POST', `/companies/${otherCompanyId}/customers`, { name: 'X', taxId: '123456789' });
    const result = await create(invoice({ customerId: other.body.id, bankAccountId: null, items: [{ ...invoice().items[0]!, productId: null }] }), otherCompanyId);
    expect(result.body.number).toBe('INV-0001');
  });
});

describe('saving', () => {
  it('computes the requirements example and copies customer and bank details', async () => {
    const result = await create(invoice());
    expect(result.body).toMatchObject({
      status: 'SENT',
      date: '2026-12-01',
      dueDate: '2026-12-11',
      customerName: 'შპს ტოიოტა ცენტრი თეგეტა',
      customerTaxId: '405006461',
      customerAddress: 'თბილისი',
      bankName: 'სს თიბისი ბანკი',
      bankCode: 'TBCBGE22',
      iban: 'GE29NB0000000101904917',
      vatRateBp: 1800,
      subtotal: 720000,
      discountTotal: 0,
      netTotal: 610169,
      vatTotal: 109831,
      total: 720000,
    });
    expect(result.body.items).toEqual([
      expect.objectContaining({ position: 1, name: 'MP90 ECO XTREME 5 L', quantity: 8000, unitPrice: 90000, lineTotal: 720000 }),
    ]);
  });

  it.each(['INCLUDED', 'ADDED', 'NONE'] as const)('matches the shared calculation with discounts (%s)', async (vatMode) => {
    const items = [
      { productId: null, name: 'A', unit: 'კგ', quantity: 2500, unitPrice: 1999, discountType: 'PERCENT' as const, discountValue: 1000 },
      { productId: null, name: 'B', unit: '', quantity: 3000, unitPrice: 3333, discountType: 'AMOUNT' as const, discountValue: 500 },
      { productId: null, name: 'C', unit: '', quantity: 1000, unitPrice: 101, discountType: null, discountValue: 0 },
    ];
    const result = await create(invoice({ vatMode, items, discountType: 'PERCENT', discountValue: 333 }));
    const expected = calculateInvoice(
      items.map((i) => ({ quantity: i.quantity, unitPrice: i.unitPrice, discount: { type: i.discountType, value: i.discountValue } })),
      vatMode,
      { type: 'PERCENT', value: 333 },
    );
    expect(result.body).toMatchObject({
      subtotal: expected.subtotal,
      discountTotal: expected.discount,
      netTotal: expected.net,
      vatTotal: expected.vat,
      total: expected.total,
    });
    expect(result.body.items.reduce((sum, item) => sum + item.lineTotal, 0)).toBe(result.body.subtotal);
  });

  it('never accepts totals from the browser', async () => {
    const result = await call('POST', `/companies/${companyId}/invoices`, { ...invoice(), total: 1 });
    expect(result.status).toBe(400);
  });

  it('saves an incomplete draft', async () => {
    const draft = await create(invoice({ status: 'DRAFT', customerId: null, bankAccountId: null, items: [], dueDate: null }));
    expect(draft.status).toBe(201);
    expect(draft.body).toMatchObject({ status: 'DRAFT', customerName: '', total: 0, items: [] });
    expect(draft.body.number).toMatch(/^INV-\d{4}$/);
  });

  it.each([
    [{ customerId: null }, 'customerId'],
    [{ items: [] }, 'items'],
    [{ dueDate: '2026-11-30' }, 'dueDate'],
    [{ date: '2026-02-30' }, 'date'],
  ])('refuses a finished invoice with %j', async (overrides, field) => {
    const result = await call<{ field: string }>('POST', `/companies/${companyId}/invoices`, invoice(overrides as Partial<InvoiceInput>));
    expect(result.status).toBe(400);
    expect(result.body.field).toBe(field);
  });

  it('points at the line with a bad value', async () => {
    const items = [invoice().items[0]!, { ...invoice().items[0]!, name: '' }];
    const noName = await call<{ field: string }>('POST', `/companies/${companyId}/invoices`, invoice({ items }));
    expect(noName.body.field).toBe('items.1.name');

    const zero = await call<{ field: string }>('POST', `/companies/${companyId}/invoices`, invoice({ items: [{ ...items[0]!, quantity: 0 }] }));
    expect(zero.body.field).toBe('items.0.quantity');

    const bigDiscount = await call<{ field: string; error: string }>(
      'POST',
      `/companies/${companyId}/invoices`,
      invoice({ items: [{ ...items[0]!, discountType: 'AMOUNT', discountValue: 999999999 }] }),
    );
    expect(bigDiscount.body.field).toBe('items.0.discount');
    expect(bigDiscount.body.error).toContain('თანხაზე მეტია');

    const invoiceDiscount = await call<{ field: string }>(
      'POST',
      `/companies/${companyId}/invoices`,
      invoice({ discountType: 'PERCENT', discountValue: 10001 }),
    );
    expect(invoiceDiscount.body.field).toBe('discount');
  });

  it('refuses customers, bank accounts and products of another company', async () => {
    const otherCustomer = await call<CustomerDto>('POST', `/companies/${otherCompanyId}/customers`, { name: 'Y', taxId: '223456789' });
    expect((await call<{ field: string }>('POST', `/companies/${companyId}/invoices`, invoice({ customerId: otherCustomer.body.id }))).body.field).toBe('customerId');
    const otherBank = await call<BankAccountDto>('POST', `/companies/${otherCompanyId}/bank-accounts`, { bankName: 'B', iban: 'GE29NB0000000101904917' });
    expect((await call<{ field: string }>('POST', `/companies/${companyId}/invoices`, invoice({ bankAccountId: otherBank.body.id }))).body.field).toBe('bankAccountId');
    const otherProduct = await call<ProductDto>('POST', `/companies/${otherCompanyId}/products`, { name: 'P', price: 1, currency: 'GEL', vatMode: 'NONE' });
    const items = [{ ...invoice().items[0]!, productId: otherProduct.body.id }];
    expect((await call<{ field: string }>('POST', `/companies/${companyId}/invoices`, invoice({ items }))).status).toBe(400);
  });

  it('refuses an archived customer on a new invoice', async () => {
    const archived = await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'ძველი', taxId: '323456789' });
    await call('PATCH', `/customers/${archived.body.id}`, { archived: true });
    const result = await call<{ field: string }>('POST', `/companies/${companyId}/invoices`, invoice({ customerId: archived.body.id }));
    expect(result.body.field).toBe('customerId');
  });
});

describe('editing', () => {
  it('recalculates on update and keeps the number', async () => {
    const created = await create(invoice({ status: 'DRAFT' }));
    const updated = await call<InvoiceDto>('PUT', `/invoices/${created.body.id}`, {
      ...invoice({ status: 'SENT' }),
      items: [{ ...invoice().items[0]!, quantity: 1000 }],
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ number: created.body.number, status: 'SENT', total: 90000, netTotal: 76271, vatTotal: 13729 });
    expect(updated.body.items).toHaveLength(1);
  });

  it('allows changing the number only to a free one', async () => {
    const created = await create(invoice());
    const taken = await call('PUT', `/invoices/${created.body.id}`, invoice({ number: 'INV-0001' }));
    expect(taken.status).toBe(409);
    const changed = await call<InvoiceDto>('PUT', `/invoices/${created.body.id}`, invoice({ number: 'ხელით-77' }));
    expect(changed.body.number).toBe('ხელით-77');
  });
});

describe('term templates', () => {
  it('adds, edits and deletes payment and delivery templates', async () => {
    const delivery = await call<TermTemplateDto>('POST', `/companies/${companyId}/term-templates`, {
      kind: 'DELIVERY',
      title: '3 დღეში',
      text: 'მიწოდება თანხის მიღებიდან 3 სამუშაო დღეში.',
    });
    expect(delivery.status).toBe(201);
    const edited = await call<TermTemplateDto>('PATCH', `/term-templates/${delivery.body.id}`, { title: '3 სამუშაო დღეში' });
    expect(edited.body).toMatchObject({ kind: 'DELIVERY', title: '3 სამუშაო დღეში' });

    const list = await call<TermTemplateDto[]>('GET', `/companies/${companyId}/term-templates?kind=DELIVERY`);
    expect(list.body.map((t) => t.title)).toEqual(['3 სამუშაო დღეში']);

    expect((await call('POST', `/companies/${companyId}/term-templates`, { kind: 'PAYMENT', title: '', text: 'x' })).status).toBe(400);
    expect((await call('DELETE', `/term-templates/${delivery.body.id}`)).status).toBe(204);
  });

  it('deleting the default payment term clears the default', async () => {
    const company = await call<CompanyDto>('GET', `/companies/${companyId}`);
    expect(company.body.defaultPaymentTermId).not.toBeNull();
    await call('DELETE', `/term-templates/${company.body.defaultPaymentTermId}`);
    const after = await call<CompanyDto>('GET', `/companies/${companyId}`);
    expect(after.body.defaultPaymentTermId).toBeNull();
  });
});
