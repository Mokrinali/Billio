import fs from 'node:fs';
import path from 'node:path';
import type { BankAccountDto, CompanyDto, CustomerDto, InvoiceDto, InvoiceInput, Language } from '@billio/shared';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import QRCode from 'qrcode';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { qrText } from './document/invoiceDocument.ts';
import { escapeHtml, textOnAccent } from './document/invoiceHtml.ts';
import { closePdfBrowser } from './document/pdf.ts';
import { useTestApi } from './test/helpers.ts';

const { call, state } = useTestApi();

const LOGO = new Uint8Array(fs.readFileSync(path.resolve(import.meta.dirname, '../../logo/billio-mark.svg')));
const SIGNATURE = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><path d="M5 50 Q60 0 100 40 T195 20" stroke="#1D3E7A" stroke-width="3" fill="none"/></svg>',
);
const STAMP = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><circle cx="60" cy="60" r="55" stroke="#1D3E7A" stroke-width="4" fill="none"/></svg>',
);

let companyId: number;
let customer: CustomerDto;
let bank: BankAccountDto;

beforeAll(async () => {
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'შპს გრავიტა' })).body.id;
  await call('PATCH', `/companies/${companyId}`, {
    taxId: '404988554',
    address: 'თბილისი, დ. აღმაშენებლის 129',
    phone: '+995 32 2 35 72 72',
    qrEnabled: true,
  });
  await call('PUT', `/companies/${companyId}/images/logo`, LOGO);
  customer = (
    await call<CustomerDto>('POST', `/companies/${companyId}/customers`, {
      name: 'შპს ტოიოტა ცენტრი თეგეტა',
      taxId: '405006461',
      address: 'თბილისი, წერეთლის 118',
    })
  ).body;
  bank = (
    await call<BankAccountDto>('POST', `/companies/${companyId}/bank-accounts`, {
      bankName: 'სს თიბისი ბანკი',
      bankCode: 'TBCBGE22',
      iban: 'GE29NB0000000101904917',
    })
  ).body;
});

afterAll(async () => {
  await closePdfBrowser();
});

function invoiceBody(lineCount: number, language: Language, overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  const first = { productId: null, name: 'MP90 ECO XTREME 5 L', unit: 'ცალი', quantity: 8000, unitPrice: 90000, discountType: null, discountValue: 0 };
  const items = [first];
  for (let i = 2; i <= lineCount; i++) {
    items.push({ ...first, name: `სამშენებლო მასალა ${i} — ცემენტი M400`, unit: 'კგ', quantity: 1000 * i, unitPrice: 1250 });
  }
  return {
    status: 'SENT',
    number: null,
    date: '2026-12-01',
    dueDate: '2026-12-11',
    customerId: customer.id,
    bankAccountId: bank.id,
    currency: 'GEL',
    vatMode: 'INCLUDED',
    language,
    discountType: null,
    discountValue: 0,
    paymentTerms: 'გადახდა ხორციელდება 100% ავანსით.',
    deliveryTerms: 'მიწოდება თანხის მიღებიდან 3 სამუშაო დღეში.',
    note: '',
    items,
    ...overrides,
  };
}

async function createInvoice(body: InvoiceInput): Promise<InvoiceDto> {
  const result = await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, body);
  expect(result.status).toBe(201);
  return result.body;
}

async function fetchPdf(id: number) {
  const response = await fetch(`${state.base}/invoices/${id}/pdf`);
  const data = new Uint8Array(await response.arrayBuffer());
  return { response, data };
}

/** Text of each page, with all whitespace removed (pdf.js may split words into pieces). */
async function pdfPages(data: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: data.slice(), disableFontFace: true, useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join('').replace(/\s+/g, ''));
  }
  await pdf.destroy();
  return pages;
}

const squash = (text: string) => text.replace(/\s+/g, '');

describe('PDF', { timeout: 60_000 }, () => {
  const expected: Record<Language, string[]> = {
    KA: ['ინვოისი', 'გამყიდველი', 'მყიდველი', 'დასახელება', 'სულგადასახდელი', 'შვიდიათასორასილარიდა00თეთრი', 'ბ.ა.'],
    EN: ['Invoice', 'Seller', 'Buyer', 'Description', 'Totaldue', 'Seventhousandtwohundredlariand00tetri', 'L.S.'],
    BILINGUAL: ['ინვოისი', 'Invoice', 'სულგადასახდელი', 'Totaldue', 'შვიდიათასორასილარიდა00თეთრი', 'Seventhousandtwohundredlariand00tetri'],
  };

  for (const language of ['KA', 'EN', 'BILINGUAL'] as const) {
    it(`1 line in ${language}: correct letters, fonts embedded, one page`, async () => {
      const invoice = await createInvoice(invoiceBody(1, language));
      const { response, data } = await fetchPdf(invoice.id);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/pdf');
      expect(new TextDecoder().decode(data.slice(0, 5))).toBe('%PDF-');

      const raw = new TextDecoder('latin1').decode(data);
      expect(raw).toMatch(/NotoSansGeorgian/);
      expect(raw).toMatch(/NotoSans-/);

      const pages = await pdfPages(data);
      expect(pages).toHaveLength(1);
      const text = pages[0]!;
      // Party titles are shown in capitals in English ("BUYER"), so compare ignoring case.
      for (const word of expected[language]) expect(text.toLowerCase()).toContain(word.toLowerCase());
      // Names, numbers and amounts as typed, with Georgian letters intact
      for (const word of ['შპსგრავიტა', 'შპსტოიოტაცენტრითეგეტა', '405006461', invoice.number, '7,200.00₾', '6,101.69₾', '1,098.31₾', 'GE29NB000000010190491']) {
        expect(text).toContain(squash(word));
      }
    });
  }

  it('40 lines: the table goes on to the next page with its header, totals and signature stay together', async () => {
    const invoice = await createInvoice(invoiceBody(40, 'KA'));
    expect(invoice.items).toHaveLength(40);
    const { data } = await fetchPdf(invoice.id);
    const pages = await pdfPages(data);
    expect(pages.length).toBeGreaterThanOrEqual(2);

    // Every page that has lines also has the table header.
    for (const page of pages.filter((p) => p.includes('სამშენებლომასალა'))) {
      expect(page).toContain('დასახელება');
      expect(page).toContain('რაოდ.');
    }
    // All 40 lines are there, each exactly once.
    const all = pages.join('');
    for (let i = 2; i <= 40; i++) expect(all).toContain(`სამშენებლომასალა${i}—`);
    expect(all.split('MP90ECOXTREME5L').length - 1).toBe(1);

    // The total, the amount in words and the signature are on the same page.
    const closing = pages.findIndex((p) => p.includes('სულგადასახდელი'));
    expect(closing).toBeGreaterThanOrEqual(0);
    expect(pages[closing]).toContain('თანხასიტყვიერად');
    expect(pages[closing]).toContain('ხელმოწერა');
    expect(pages[closing]).toContain('ბ.ა.');

    // Page numbers in the footer
    expect(pages[0]).toContain(`1/${pages.length}`);
  });

  it('40 lines in English and bilingual also paginate cleanly', async () => {
    for (const language of ['EN', 'BILINGUAL'] as const) {
      const invoice = await createInvoice(invoiceBody(40, language));
      const pages = await pdfPages((await fetchPdf(invoice.id)).data);
      expect(pages.length).toBeGreaterThanOrEqual(2);
      const closing = pages.findIndex((p) => p.includes('Totaldue'));
      expect(pages[closing]).toContain('Signature');
      for (const page of pages.filter((p) => p.includes('სამშენებლომასალა'))) expect(page).toContain('Description');
    }
  });

  it('names the file Invoice_number_customer.pdf, keeping Georgian letters', async () => {
    const invoice = await createInvoice(invoiceBody(1, 'KA'));
    const { response } = await fetchPdf(invoice.id);
    const disposition = response.headers.get('content-disposition')!;
    expect(disposition).toContain(`attachment; filename="Invoice_${invoice.number}_`);
    const encoded = /filename\*=UTF-8''(.+)$/.exec(disposition)![1]!;
    expect(decodeURIComponent(encoded)).toBe(`Invoice_${invoice.number}_შპს ტოიოტა ცენტრი თეგეტა.pdf`);
  });

  it('works for every template and an incomplete draft', async () => {
    for (const invoiceTemplate of ['classic', 'minimal', 'color'] as const) {
      await call('PATCH', `/companies/${companyId}`, { invoiceTemplate });
      const invoice = await createInvoice(invoiceBody(3, 'KA'));
      const { response, data } = await fetchPdf(invoice.id);
      expect(response.status).toBe(200);
      expect((await pdfPages(data))[0]).toContain('სულგადასახდელი');
    }
    await call('PATCH', `/companies/${companyId}`, { invoiceTemplate: 'classic' });
    const draft = await createInvoice(invoiceBody(0, 'KA', { status: 'DRAFT', customerId: null, bankAccountId: null, items: [] }));
    expect((await fetchPdf(draft.id)).response.status).toBe(200);
  });
});

describe('document HTML', () => {
  async function documentHtml(id: number) {
    const response = await fetch(`${state.base}/invoices/${id}/document`);
    return { response, html: await response.text() };
  }

  it('is a standalone page that cannot run scripts', async () => {
    const invoice = await createInvoice(invoiceBody(1, 'KA'));
    const { response, html } = await documentHtml(invoice.id);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('@font-face');
    expect(html).not.toContain('Billio'); // no Billio branding on the customer's invoice
  });

  it('escapes what people type', async () => {
    const evil = await call<CustomerDto>('POST', `/companies/${companyId}/customers`, {
      name: '<script>alert(1)</script> & "შპს"',
      taxId: '111111111',
    });
    const invoice = await createInvoice(invoiceBody(1, 'KA', { customerId: evil.body.id, note: '<img src=x onerror=alert(1)>' }));
    const { html } = await documentHtml(invoice.id);
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&#60;script&#62;');
  });

  it('shows the logo, or an empty space without one', async () => {
    const withLogo = await documentHtml((await createInvoice(invoiceBody(1, 'KA'))).id);
    expect(withLogo.html).toMatch(/<div class="logo"><img src="data:image\/svg\+xml;base64,/);
    await call('DELETE', `/companies/${companyId}/images/logo`);
    const without = await documentHtml((await createInvoice(invoiceBody(1, 'KA'))).id);
    expect(without.html).toContain('<div class="logo"></div>');
    await call('PUT', `/companies/${companyId}/images/logo`, LOGO);
  });

  it('inserts signature and stamp only when switched on; otherwise a line and "ბ.ა."', async () => {
    await call('PUT', `/companies/${companyId}/images/signature`, SIGNATURE);
    await call('PUT', `/companies/${companyId}/images/stamp`, STAMP);

    const off = await documentHtml((await createInvoice(invoiceBody(1, 'KA'))).id);
    expect(off.html).not.toContain('class="sign__img"');
    expect(off.html).toContain('<span class="stamp__place"><span>ბ.ა.</span></span>');

    await call('PATCH', `/companies/${companyId}`, { autoInsertSignature: true });
    const on = await documentHtml((await createInvoice(invoiceBody(1, 'KA'))).id);
    expect(on.html).toContain('class="sign__img"');
    expect(on.html).toContain('class="stamp__img"');
    expect(on.html).not.toContain('<span class="stamp__place">');
    await call('PATCH', `/companies/${companyId}`, { autoInsertSignature: false });
  });

  it('shows the QR code only when switched on and a bank account is chosen', async () => {
    const on = await documentHtml((await createInvoice(invoiceBody(1, 'KA'))).id);
    expect(on.html).toMatch(/<div class="qr"[^>]*><svg/);

    const noBank = await documentHtml((await createInvoice(invoiceBody(1, 'KA', { bankAccountId: null }))).id);
    expect(noBank.html).not.toContain('class="qr"');

    await call('PATCH', `/companies/${companyId}`, { qrEnabled: false });
    const off = await documentHtml((await createInvoice(invoiceBody(1, 'KA'))).id);
    expect(off.html).not.toContain('class="qr"');
    await call('PATCH', `/companies/${companyId}`, { qrEnabled: true });
  });

  it('QR opens the bank payment link when the account has one, with a caption; text otherwise', async () => {
    const link = 'https://tbcbank.ge/qr/example-account';
    const qrOf = async (text: string) => QRCode.toString(text, { type: 'svg', errorCorrectionLevel: 'M', margin: 0 });

    const bad = await call<{ error: string; field?: string }>('PATCH', `/bank-accounts/${bank.id}`, { paymentLink: 'javascript:alert(1)' });
    expect(bad.status).toBe(400);
    expect(bad.body.field).toBe('paymentLink');
    expect((await call('PATCH', `/bank-accounts/${bank.id}`, { paymentLink: 'http://tbcbank.ge/qr/x' })).status).toBe(400);

    const saved = await call<BankAccountDto>('PATCH', `/bank-accounts/${bank.id}`, { paymentLink: `  ${link}  ` });
    expect(saved.status).toBe(200);
    expect(saved.body.paymentLink).toBe(link);

    const invoice = await createInvoice(invoiceBody(1, 'KA'));
    const withLink = await documentHtml(invoice.id);
    expect(withLink.html).toContain(await qrOf(link));
    expect(withLink.html).toContain('გადასახდელად დაასკანერე ბანკის აპით');
    const english = await documentHtml((await createInvoice(invoiceBody(1, 'EN'))).id);
    expect(english.html).toContain('Scan with your bank app to pay');

    expect((await call('PATCH', `/bank-accounts/${bank.id}`, { paymentLink: 'https://tbcbank.ge/qr\n123' })).status).toBe(400);
    expect((await call('PATCH', `/bank-accounts/${bank.id}`, { paymentLink: 'https://user:pass@tbcbank.ge/qr' })).status).toBe(400);

    // The account gets another IBAN: the link belonged to the old number and is dropped, so neither
    // the old invoice nor a new one pairs it with the new IBAN.
    const changed = await call<BankAccountDto>('PATCH', `/bank-accounts/${bank.id}`, { iban: 'GE60NB0000000123456789' });
    expect(changed.body.paymentLink).toBe('');
    const moved = await documentHtml(invoice.id);
    expect(moved.html).toMatch(/<div class="qr"[^>]*><svg/);
    expect(moved.html).not.toContain(await qrOf(link));
    expect(moved.html).not.toContain('დაასკანერე ბანკის აპით');
    const fresh = await documentHtml((await createInvoice(invoiceBody(1, 'KA'))).id);
    expect(fresh.html).not.toContain(await qrOf(link));
    // IBAN and link changed together: the new link is kept.
    const both = await call<BankAccountDto>('PATCH', `/bank-accounts/${bank.id}`, { iban: 'GE29NB0000000101904917', paymentLink: link });
    expect(both.body.paymentLink).toBe(link);

    // Emptied: back to the text QR.
    await call('PATCH', `/bank-accounts/${bank.id}`, { paymentLink: '' });
    const plain = await documentHtml(invoice.id);
    expect(plain.html).not.toContain(await qrOf(link));
    expect(plain.html).not.toContain('class="qr__caption"');
  });

  it('uses the chosen template and colour', async () => {
    await call('PATCH', `/companies/${companyId}`, { invoiceTemplate: 'color', accentColor: '#1D3E7A' });
    const { html } = await documentHtml((await createInvoice(invoiceBody(1, 'KA'))).id);
    expect(html).toContain('class="tpl-color mode-screen"');
    expect(html).toContain('--accent: #1D3E7A');
    await call('PATCH', `/companies/${companyId}`, { invoiceTemplate: 'classic', accentColor: '#0F6B5C' });
  });

  it('bilingual shows both labels side by side', async () => {
    const { html } = await documentHtml((await createInvoice(invoiceBody(1, 'BILINGUAL'))).id);
    expect(html).toContain('ინვოისი <span class="en">/ Invoice</span>');
    expect(html).toContain('<span class="th-ka">დასახელება</span><span class="th-en">Description</span>');
  });
});

describe('helpers', () => {
  it('QR text holds recipient, IBAN, amount, currency and number', () => {
    const invoice = { iban: 'GE29NB0000000101904917', total: 720000, currency: 'GEL', number: 'INV-0001', language: 'KA' } as InvoiceDto;
    expect(qrText(invoice, 'შპს გრავიტა')).toBe('მიმღები: შპს გრავიტა\nIBAN: GE29NB0000000101904917\nთანხა: 7200.00 GEL\nინვოისი: INV-0001');
    expect(qrText({ ...invoice, language: 'EN' }, 'Gravita LLC')).toContain('Amount: 7200.00 GEL');
  });

  it('picks readable text on the accent colour', () => {
    expect(textOnAccent('#0F6B5C')).toBe('#FFFFFF');
    expect(textOnAccent('#FFE066')).toBe('#17201E');
  });

  it('escapes HTML', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&#60;a href=&#34;x&#34;&#62;&#39;&#38;&#39;&#60;/a&#62;');
  });
});
