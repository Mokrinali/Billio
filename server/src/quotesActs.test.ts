import {
  addDaysIso,
  DEFAULT_ACT_TEMPLATE,
  toIsoDate,
  type ActDto,
  type CompanyDto,
  type CustomerDto,
  type InvoiceDto,
  type NumberingDto,
  type QuoteDto,
  type QuoteInput,
  type QuoteListItem,
} from '@billio/shared';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePdfBrowser } from './document/pdf.ts';
import { useTestApi } from './test/helpers.ts';

const { call, state } = useTestApi();
const today = toIsoDate(new Date());

let companyId: number;
let customer: CustomerDto;

beforeAll(async () => {
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'შპს გრავიტა' })).body.id;
  customer = (await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'შპს ტოიოტა ცენტრი თეგეტა', taxId: '405006461', address: 'თბილისი' })).body;
});

afterAll(async () => {
  await closePdfBrowser();
});

function quoteBody(overrides: Partial<QuoteInput> = {}): QuoteInput {
  return {
    number: null,
    date: today,
    validUntil: addDaysIso(today, 14),
    customerId: customer.id,
    bankAccountId: null,
    currency: 'GEL',
    vatMode: 'ADDED',
    language: 'KA',
    discountType: 'PERCENT',
    discountValue: 500,
    paymentTerms: '50% ავანსი, 50% მიწოდებისას.',
    deliveryTerms: 'მიწოდება 5 სამუშაო დღეში.',
    note: '',
    items: [
      { productId: null, name: 'MP90 ECO XTREME 5 L', unit: 'ცალი', quantity: 8000, unitPrice: 90000, discountType: null, discountValue: 0 },
      { productId: null, name: 'მონტაჟი', unit: 'საათი', quantity: 3000, unitPrice: 5000, discountType: 'AMOUNT', discountValue: 1000 },
    ],
    ...overrides,
  };
}

async function pdfText(url: string): Promise<{ status: number; text: string; fileName: string }> {
  const response = await fetch(state.base + url);
  const data = new Uint8Array(await response.arrayBuffer());
  if (response.status !== 200) return { status: response.status, text: '', fileName: '' };
  const pdf = await getDocument({ data, disableFontFace: true, useSystemFonts: false }).promise;
  let text = '';
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    text += content.items.map((item) => ('str' in item ? item.str : '')).join('');
  }
  await pdf.destroy();
  const disposition = response.headers.get('content-disposition') ?? '';
  const fileName = decodeURIComponent(/filename\*=UTF-8''(.+)$/.exec(disposition)?.[1] ?? '');
  return { status: 200, text: text.replace(/\s+/g, ''), fileName };
}

describe('quotes', () => {
  it('have their own numbering, separate from invoices', async () => {
    const first = await call<QuoteDto>('POST', `/companies/${companyId}/quotes`, quoteBody());
    expect(first.status).toBe(201);
    expect(first.body.number).toBe('QT-0001');
    expect((await call<{ number: string }>('GET', `/companies/${companyId}/invoices/next-number`)).body.number).toBe('INV-0001');

    await call('PATCH', `/companies/${companyId}/numbering?doc=QUOTE`, { prefix: 'შეთ-' });
    const numbering = await call<NumberingDto>('GET', `/companies/${companyId}/numbering?doc=QUOTE`);
    expect(numbering.body.preview).toBe('შეთ-0002');
    expect((await call<NumberingDto>('GET', `/companies/${companyId}/numbering`)).body.prefix).toBe('INV-');
    await call('PATCH', `/companies/${companyId}/numbering?doc=QUOTE`, { prefix: 'QT-' });
    expect((await call('GET', `/companies/${companyId}/numbering?doc=BILL`)).status).toBe(400);
  });

  it('compute totals like an invoice and keep "valid until"', async () => {
    const quote = (await call<QuoteDto>('POST', `/companies/${companyId}/quotes`, quoteBody())).body;
    // 7,200 + (150 − 10) = 7,340; −5% = 6,973; +18% VAT = 8,228.14
    expect(quote).toMatchObject({ subtotal: 734000, discountTotal: 36700, netTotal: 697300, vatTotal: 125514, total: 822814 });
    expect(quote.validUntil).toBe(addDaysIso(today, 14));
    expect(quote.expired).toBe(false);
  });

  it('check customer, lines and dates', async () => {
    const noCustomer = await call<{ field: string }>('POST', `/companies/${companyId}/quotes`, quoteBody({ customerId: null }));
    expect(noCustomer.body.field).toBe('customerId');
    const early = await call<{ field: string }>('POST', `/companies/${companyId}/quotes`, quoteBody({ validUntil: addDaysIso(today, -1) }));
    expect(early.body.field).toBe('validUntil');
    expect((await call('POST', `/companies/${companyId}/quotes`, { ...quoteBody(), status: 'SENT' })).status).toBe(400);
  });

  it('are listed, searchable, marked expired, and edited', async () => {
    const old = (
      await call<QuoteDto>('POST', `/companies/${companyId}/quotes`, quoteBody({ date: addDaysIso(today, -30), validUntil: addDaysIso(today, -1) }))
    ).body;
    const list = (await call<QuoteListItem[]>('GET', `/companies/${companyId}/quotes`)).body;
    expect(list.find((q) => q.id === old.id)?.expired).toBe(true);
    expect((await call<QuoteListItem[]>('GET', `/companies/${companyId}/quotes?q=${old.number}`)).body).toHaveLength(1);

    const edited = await call<QuoteDto>('PUT', `/quotes/${old.id}`, quoteBody({ validUntil: addDaysIso(today, 30), note: 'განახლებული' }));
    expect(edited.body).toMatchObject({ number: old.number, note: 'განახლებული', expired: false });
  });

  it('are deleted without freeing the number', async () => {
    const quote = (await call<QuoteDto>('POST', `/companies/${companyId}/quotes`, quoteBody())).body;
    expect((await call('DELETE', `/quotes/${quote.id}`)).status).toBe(204);
    expect((await call('GET', `/quotes/${quote.id}`)).status).toBe(404);
    expect((await call('POST', `/companies/${companyId}/quotes`, quoteBody({ number: quote.number }))).status).toBe(409);
  });
});

describe('quote → invoice → act (the block check)', { timeout: 60_000 }, () => {
  let quote: QuoteDto;
  let invoice: InvoiceDto;
  let act: ActDto;

  it('converts a quote into an invoice with everything, a new number and today\'s date', async () => {
    quote = (await call<QuoteDto>('POST', `/companies/${companyId}/quotes`, quoteBody({ date: addDaysIso(today, -3) }))).body;
    const converted = await call<InvoiceDto>('POST', `/quotes/${quote.id}/convert`);
    expect(converted.status).toBe(201);
    invoice = converted.body;
    expect(invoice.number).toMatch(/^INV-\d{4}$/);
    expect(invoice).toMatchObject({
      date: today,
      status: 'SENT',
      customerName: quote.customerName,
      currency: quote.currency,
      vatMode: quote.vatMode,
      discountType: 'PERCENT',
      discountValue: 500,
      paymentTerms: quote.paymentTerms,
      deliveryTerms: quote.deliveryTerms,
      subtotal: quote.subtotal,
      discountTotal: quote.discountTotal,
      netTotal: quote.netTotal,
      vatTotal: quote.vatTotal,
      total: quote.total,
      quote: { id: quote.id, number: quote.number },
    });
    expect(invoice.items.map((i) => [i.name, i.quantity, i.unitPrice, i.lineTotal])).toEqual(
      quote.items.map((i) => [i.name, i.quantity, i.unitPrice, i.lineTotal]),
    );

    // The quote shows which invoice was made from it, and cannot be converted twice.
    expect((await call<QuoteDto>('GET', `/quotes/${quote.id}`)).body.invoice).toEqual({ id: invoice.id, number: invoice.number });
    const again = await call<{ error: string }>('POST', `/quotes/${quote.id}/convert`);
    expect(again.status).toBe(409);
    expect(again.body.error).toContain(invoice.number);
  });

  it('makes an acceptance act from the invoice, with the template text filled in', async () => {
    const created = await call<ActDto>('POST', `/invoices/${invoice.id}/act`);
    expect(created.status).toBe(201);
    act = created.body;
    expect(act.number).toBe('ACT-0001');
    expect(act.date).toBe(today);
    expect(act.invoice).toMatchObject({ id: invoice.id, number: invoice.number, total: invoice.total });
    expect(act.text).toContain('შპს გრავიტა');
    expect(act.text).toContain('შპს ტოიოტა ცენტრი თეგეტა');
    expect(act.text).toContain(invoice.number);
    expect(act.text).toContain('8,228.14 ₾');

    const linked = await call<InvoiceDto>('GET', `/invoices/${invoice.id}`);
    expect(linked.body.act).toEqual({ id: act.id, number: act.number });
    expect(linked.body.quote).toEqual({ id: quote.id, number: quote.number });
    expect((await call('POST', `/invoices/${invoice.id}/act`)).status).toBe(409);
  });

  it('all three PDFs show the same amounts', async () => {
    const [quotePdf, invoicePdf, actPdf] = await Promise.all([
      pdfText(`/quotes/${quote.id}/pdf`),
      pdfText(`/invoices/${invoice.id}/pdf`),
      pdfText(`/acts/${act.id}/pdf`),
    ]);
    expect([quotePdf.status, invoicePdf.status, actPdf.status]).toEqual([200, 200, 200]);

    expect(quotePdf.text).toContain('კომერციულიწინადადება');
    expect(quotePdf.text).toContain('ძალაშია');
    expect(invoicePdf.text).toContain('ინვოისი');
    expect(actPdf.text).toContain('მიღება-ჩაბარებისაქტი');
    expect(actPdf.text).toContain('შემსრულებელი');
    expect(actPdf.text).toContain('დამკვეთი');
    expect(actPdf.text).toContain(`საფუძველი:ინვოისი№${invoice.number}`);

    for (const pdf of [quotePdf, invoicePdf, actPdf]) {
      expect(pdf.text).toContain('8,228.14₾');
      expect(pdf.text).toContain('რვაათასორასოცდარვალარიდა14თეთრი');
    }
    for (const pdf of [quotePdf, invoicePdf]) {
      expect(pdf.text).toContain('6,973.00₾'); // net
      expect(pdf.text).toContain('1,255.14₾'); // VAT
    }
    expect(quotePdf.fileName).toBe(`Quote_${quote.number}_შპს ტოიოტა ცენტრი თეგეტა.pdf`);
    expect(actPdf.fileName).toBe(`Act_${act.number}_შპს ტოიოტა ცენტრი თეგეტა.pdf`);
  });

  it('keeps the act text when the template changes; a new act uses the new template', async () => {
    await call('PATCH', `/companies/${companyId}`, { actTextTemplate: 'მყიდველმა {მყიდველი} მიიღო ინვოისი {ინვოისი}.' });
    expect((await call<ActDto>('GET', `/acts/${act.id}`)).body.text).toBe(act.text);

    expect((await call('DELETE', `/acts/${act.id}`)).status).toBe(204);
    expect((await call<InvoiceDto>('GET', `/invoices/${invoice.id}`)).body.act).toBeNull();
    const second = (await call<ActDto>('POST', `/invoices/${invoice.id}/act`)).body;
    expect(second.number).toBe('ACT-0002'); // the deleted act's number is not reused
    expect(second.text).toBe(`მყიდველმა შპს ტოიოტა ცენტრი თეგეტა მიიღო ინვოისი ${invoice.number}.`);
    await call('PATCH', `/companies/${companyId}`, { actTextTemplate: '' });
  });

  it('does not make an act from a draft', async () => {
    const draft = await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, {
      ...quoteBody(),
      validUntil: undefined,
      status: 'DRAFT',
      dueDate: null,
    } as never);
    expect(draft.status).toBe(201);
    expect((await call('POST', `/invoices/${draft.body.id}/act`)).status).toBe(409);
  });

  it('the standard act text is used while the template is empty', async () => {
    const company = (await call<CompanyDto>('GET', `/companies/${companyId}`)).body;
    expect(company.actTextTemplate).toBe('');
    expect(DEFAULT_ACT_TEMPLATE).toContain('{მყიდველი}');
  });
});
