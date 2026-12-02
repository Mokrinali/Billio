import { addDaysIso, toIsoDate, type CompanyDto, type CustomerDto, type InvoiceDto, type InvoiceInput, type ReportDto } from '@billio/shared';
import ExcelJS from 'exceljs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePdfBrowser } from './document/pdf.ts';
import { useTestApi } from './test/helpers.ts';

const { call, state } = useTestApi();
const today = toIsoDate(new Date());
const year = today.slice(0, 4);
const from = `${year}-01-01`;

let companyId: number;
let alfa: CustomerDto;
let beta: CustomerDto;

beforeAll(async () => {
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'შპს გრავიტა' })).body.id;
  alfa = (await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'შპს ალფა', taxId: '405006461' })).body;
  beta = (await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'შპს ბეტა', taxId: '205006462' })).body;
});

afterAll(async () => {
  await closePdfBrowser();
});

function body(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    status: 'SENT',
    number: null,
    date: from,
    dueDate: null,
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
    items: [{ productId: null, name: 'კონსულტაცია', unit: 'საათი', quantity: 2000, unitPrice: 50000, discountType: null, discountValue: 0 }],
    ...overrides,
  };
}

async function invoice(overrides: Partial<InvoiceInput> = {}) {
  const response = await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, body(overrides));
  expect(response.status).toBe(201);
  return response.body;
}

async function download(url: string) {
  const response = await fetch(state.base + url);
  return { response, data: Buffer.from(await response.arrayBuffer()) };
}

describe('sales report', () => {
  let report: ReportDto;

  beforeAll(async () => {
    // GEL: alfa 1000.00 on 1 January (paid 400.00), beta 250.00 today; USD: beta 300.00
    const first = await invoice();
    await call('POST', `/invoices/${first.id}/payments`, { date: today, amount: 40000 });
    await invoice({
      customerId: beta.id,
      date: today,
      items: [{ productId: null, name: 'მიტანა', unit: 'სერვისი', quantity: 1000, unitPrice: 25000, discountType: null, discountValue: 0 }],
    });
    await invoice({ customerId: beta.id, currency: 'USD', items: [{ productId: null, name: 'კონსულტაცია', unit: 'საათი', quantity: 1000, unitPrice: 30000, discountType: null, discountValue: 0 }] });
    // Not counted: a draft, a deleted invoice, and one from last year.
    await invoice({ status: 'DRAFT' });
    const deleted = await invoice();
    await call('DELETE', `/invoices/${deleted.id}`);
    await invoice({ date: `${Number(year) - 1}-12-31` });

    const response = await call<ReportDto>('GET', `/companies/${companyId}/reports?from=${from}&to=${today}`);
    expect(response.status).toBe(200);
    report = response.body;
  });

  it('counts each currency on its own', () => {
    expect(report.currencies.map((c) => [c.currency, c.salesTotal, c.invoiceCount])).toEqual([
      ['GEL', 125000, 2],
      ['USD', 30000, 1],
    ]);
    const gel = report.currencies[0]!;
    expect(gel.paidTotal).toBe(40000);
    expect(gel.unpaidTotal).toBe(85000);
  });

  it('sales by month, unpaid by customer, top customers and products', () => {
    const gel = report.currencies[0]!;
    // January has the 1000.00 invoice, this month the 250.00 one (the same month in January).
    expect(gel.months[0]!.month).toBe(`${year}-01`);
    expect(gel.months.at(-1)!.month).toBe(today.slice(0, 7));
    expect(gel.months.reduce((sum, m) => sum + m.total, 0)).toBe(125000);
    expect(gel.months[0]!.total).toBe(today.slice(5, 7) === '01' ? 125000 : 100000);
    expect(gel.unpaidByCustomer.map((row) => [row.name, row.total])).toEqual([
      ['შპს ალფა', 60000],
      ['შპს ბეტა', 25000],
    ]);
    expect(gel.topCustomers.map((row) => row.name)).toEqual(['შპს ალფა', 'შპს ბეტა']);
    expect(gel.topProducts[0]).toMatchObject({ name: 'კონსულტაცია', unit: 'საათი', quantity: 2000, total: 100000 });
  });

  it('defaults to this year and rejects a reversed period', async () => {
    const fallback = (await call<ReportDto>('GET', `/companies/${companyId}/reports`)).body;
    expect([fallback.from, fallback.to]).toEqual([from, today]);
    const wrong = await call<{ error: string }>('GET', `/companies/${companyId}/reports?from=${today}&to=${addDaysIso(today, -1)}`);
    expect(wrong.status).toBe(400);
    expect((await call('GET', `/companies/${companyId}/reports?from=abc`)).status).toBe(400);
  });

  it('exports to Excel with currencies kept apart', async () => {
    const { response, data } = await download(`/companies/${companyId}/reports/export.xlsx?from=${from}&to=${today}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain(`Billio_report_${from}_${today}.xlsx`);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(data as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['შეჯამება', 'თვეები', 'გადაუხდელი', 'ტოპ მყიდველები', 'ტოპ პროდუქტები']);
    const summary = workbook.getWorksheet('შეჯამება')!;
    expect(summary.getRow(2).values).toEqual([undefined, 'GEL', 2, 1250, 400, 850]);
    expect(summary.getRow(3).values).toEqual([undefined, 'USD', 1, 300, 0, 300]);
    const unpaid = workbook.getWorksheet('გადაუხდელი')!;
    expect(unpaid.getRow(2).values).toEqual([undefined, 'შპს ალფა', 'GEL', 1, 600]);
  });

  it('exports to PDF with Georgian text', async () => {
    const { response, data } = await download(`/companies/${companyId}/reports/export.pdf?from=${from}&to=${today}`);
    expect(response.status).toBe(200);
    expect(data.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const pdf = await getDocument({ data: new Uint8Array(data), disableFontFace: true, useSystemFonts: false }).promise;
    let text = '';
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      text += content.items.map((item) => ('str' in item ? item.str : '')).join('');
    }
    const pages = pdf.numPages;
    await pdf.destroy();
    const flat = text.replace(/\s+/g, '');
    expect(flat).toContain('გაყიდვებისანგარიში');
    expect(flat).toContain('შპსგრავიტა');
    expect(flat).toContain('ტოპ10მყიდველი');
    expect(flat).toContain('1,250.00₾');
    expect(flat).toContain('300.00');
    expect(pages).toBe(2); // one page per currency
  });
});
