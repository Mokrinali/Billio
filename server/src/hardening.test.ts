// Fixes found in the full code review: local-only access, amount limits, payment status,
// numbering resets, kept bank details, quote conversion races, large imports, restored keys.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  toIsoDate,
  type BackupFileDto,
  type BankAccountDto,
  type CompanyDto,
  type CustomerDto,
  type InvoiceDto,
  type NumberingDto,
  type QuoteDto,
} from '@billio/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from './db.ts';
import { dataDir } from './paths.ts';
import { autoBackupTick, defaultBackupDir } from './services/backup.ts';
import { decryptSecret, resetSecretCache } from './services/secret.ts';
import { useTestApi } from './test/helpers.ts';

const { call, state } = useTestApi();
const today = toIsoDate(new Date());
const IBAN = 'GE29NB0000000101904917';

let companyId: number;
let customer: CustomerDto;

beforeAll(async () => {
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'შპს გრავიტა' })).body.id;
  customer = (await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'შპს ალფა', taxId: '405006461' })).body;
});

const line = (quantity: number, unitPrice: number) => ({
  productId: null,
  name: 'მომსახურება',
  unit: '',
  quantity,
  unitPrice,
  discountType: null,
  discountValue: 0,
});

function invoiceBody(items = [line(1000, 10000)], extra: Record<string, unknown> = {}) {
  return {
    status: 'SENT',
    number: null,
    date: today,
    dueDate: null,
    customerId: customer.id,
    bankAccountId: null,
    currency: 'GEL',
    vatMode: 'NONE',
    language: 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: '',
    deliveryTerms: '',
    note: '',
    items,
    ...extra,
  };
}

/** A raw request where the test controls every header, including Host. */
function rawRequest(method: string, pathName: string, headers: Record<string, string>, body = ''): Promise<{ status: number; body: string }> {
  const url = new URL(state.origin);
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: url.hostname, port: url.port, method, path: '/api' + pathName, headers: { ...headers, 'Content-Length': Buffer.byteLength(body) } },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body: text }));
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

describe('only this computer and Billio pages can use the API', () => {
  it('refuses a request whose Host is another name (DNS rebinding)', async () => {
    const response = await rawRequest('GET', '/companies', { Host: 'evil.example:3001' });
    expect(response.status).toBe(403);
    expect((await rawRequest('GET', '/companies', { Host: `localhost:${new URL(state.origin).port}` })).status).toBe(200);
  });

  it('refuses a change sent from another website, whatever the content type', async () => {
    const backups = await rawRequest('POST', '/backups', { Host: new URL(state.origin).host, Origin: 'http://evil.example' });
    expect(backups.status).toBe(403);
    const restore = await rawRequest(
      'POST',
      '/backups/restore',
      { Host: new URL(state.origin).host, Origin: 'https://evil.example', 'Content-Type': 'text/plain' },
      'zip',
    );
    expect(restore.status).toBe(403);
    const sandboxed = await rawRequest('POST', '/backups', { Host: new URL(state.origin).host, Origin: 'null' });
    expect(sandboxed.status).toBe(403);
    const crossSite = await rawRequest('POST', '/backups', { Host: new URL(state.origin).host, 'Sec-Fetch-Site': 'cross-site' });
    expect(crossSite.status).toBe(403);
  });

  it('accepts changes from the Billio page itself (through the dev proxy Host and Origin match)', async () => {
    const response = await rawRequest(
      'PATCH',
      `/companies/${companyId}`,
      { Host: '127.0.0.1:5173', Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
      JSON.stringify({ phone: '555 12 34 56' }),
    );
    expect(response.status).toBe(200);
  });

  it('refuses a page of another program on this computer (another port)', async () => {
    const response = await rawRequest(
      'POST',
      '/companies',
      { Host: '127.0.0.1:5173', Origin: 'http://localhost:8080', 'Sec-Fetch-Site': 'same-site', 'Content-Type': 'application/json' },
      JSON.stringify({ name: 'შპს უცხო' }),
    );
    expect(response.status).toBe(403);
  });

  it('refuses a Host with anything around the loopback name', async () => {
    expect((await rawRequest('GET', '/companies', { Host: '[::1].evil.com:3001' })).status).toBe(403);
    expect((await rawRequest('GET', '/companies', { Host: '127.0.0.1:3001.evil.com' })).status).toBe(403);
  });

  it('refuses an image or script tag of another site pointing at Billio', async () => {
    const host = new URL(state.origin).host;
    const embedded = await rawRequest('GET', '/companies', { Host: host, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors' });
    expect(embedded.status).toBe(403);
    // Opening Billio from a link elsewhere is fine.
    const opened = await rawRequest('GET', '/companies', { Host: host, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' });
    expect(opened.status).toBe(200);
  });
});

describe('requests sent at the same moment', () => {
  it('three "create act" at once make one act', async () => {
    const invoice = (await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, invoiceBody())).body;
    const results = await Promise.all([1, 2, 3].map(() => call('POST', `/invoices/${invoice.id}/act`)));
    expect(results.filter((result) => result.status === 201)).toHaveLength(1);
    expect(await prisma.act.count({ where: { invoiceId: invoice.id, deletedAt: null } })).toBe(1);
  });

  it('three full payments at once do not overpay', async () => {
    const invoice = (await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, invoiceBody())).body;
    const results = await Promise.all([1, 2, 3].map(() => call('POST', `/invoices/${invoice.id}/payments`, { date: today, amount: invoice.total })));
    expect(results.filter((result) => result.status === 201)).toHaveLength(1);
    const paid = (await prisma.payment.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } }))._sum.amount;
    expect(paid).toBe(invoice.total);
  });
});

describe('small holes found in the second review', () => {
  it('deleting a partial payment keeps an invoice that was marked paid by hand', async () => {
    const invoice = (await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, invoiceBody())).body;
    await call('POST', `/invoices/${invoice.id}/payments`, { date: today, amount: 4000 });
    await call('PATCH', `/invoices/${invoice.id}/status`, { status: 'PAID' });
    const payment = (await call<{ id: number }[]>('GET', `/invoices/${invoice.id}/payments`)).body[0]!;
    expect((await call<InvoiceDto>('DELETE', `/payments/${payment.id}`)).body.status).toBe('PAID');
  });

  it('a draft with an empty quantity cannot be marked sent', async () => {
    const draft = (await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, invoiceBody([line(1000, 10000), line(0, 5000)], { status: 'DRAFT' }))).body;
    expect((await call('PATCH', `/invoices/${draft.id}/status`, { status: 'SENT' })).status).toBe(409);
  });

  it('a broken character in text is saved, not a server error', async () => {
    const response = await call<CustomerDto>('PATCH', `/customers/${customer.id}`, { note: 'ნახევარი \ud800 ემოჯი' });
    expect(response.status).toBe(200);
    expect(response.body.note).toBe('ნახევარი � ემოჯი');
  });

  it('a malformed address is a bad request, not a server error', async () => {
    expect((await rawRequest('GET', '/invoices/%E0%A4%A', { Host: new URL(state.origin).host })).status).toBe(400);
  });
});

describe('amounts larger than the database holds', () => {
  it('a line above 21,474,836.47 is refused with a message, not a server error', async () => {
    const response = await call<{ error: string; field: string }>('POST', `/companies/${companyId}/invoices`, invoiceBody([line(1000, 2_500_000_000)]));
    expect(response.status).toBe(400);
    expect(response.body.error).toContain('21,474,836.47');
  });

  it('lines that fit one by one but not together are refused too', async () => {
    const response = await call<{ error: string; field: string }>(
      'POST',
      `/companies/${companyId}/invoices`,
      invoiceBody([line(30_000, 100_000_000)]),
    );
    expect(response.status).toBe(400);
    const many = await call<{ error: string; field: string }>(
      'POST',
      `/companies/${companyId}/invoices`,
      invoiceBody(Array.from({ length: 30 }, () => line(1000, 100_000_000))),
    );
    expect(many.status).toBe(400);
    expect(many.body.field).toBe('items');
  });

  it('a product price above the limit is refused, the limit itself is accepted', async () => {
    const tooBig = await call('POST', `/companies/${companyId}/products`, { name: 'ძვირი', price: 2_500_000_000, currency: 'GEL', vatMode: 'NONE' });
    expect(tooBig.status).toBe(400);
    const max = await call('POST', `/companies/${companyId}/products`, { name: 'მაქსიმუმი', price: 2_147_483_647, currency: 'GEL', vatMode: 'NONE' });
    expect(max.status).toBe(201);
  });
});

describe('payments and status', () => {
  it('an invoice marked paid by hand with a partial payment stays paid after an edit', async () => {
    const invoice = (await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, invoiceBody())).body;
    await call('PATCH', `/invoices/${invoice.id}/status`, { status: 'PAID' });
    expect((await call('POST', `/invoices/${invoice.id}/payments`, { date: today, amount: 4000 })).status).toBe(201);

    const edited = await call<InvoiceDto>('PUT', `/invoices/${invoice.id}`, invoiceBody(undefined, { number: invoice.number, note: 'შენიშვნა' }));
    expect(edited.status).toBe(200);
    expect(edited.body.status).toBe('PAID');

    // A higher total that the payment does not cover reopens it.
    const raised = await call<InvoiceDto>('PUT', `/invoices/${invoice.id}`, invoiceBody([line(2000, 10000)], { number: invoice.number }));
    expect(raised.body.status).toBe('SENT');
  });
});

describe('numbering', () => {
  it('a due yearly reset is not lost when another setting changes', async () => {
    const company = (await call<CompanyDto>('POST', '/companies', { name: 'შპს ნუმერაცია' })).body;
    await call('PATCH', `/companies/${company.id}/numbering`, { prefix: 'INV-{YYYY}-' });
    await call('PATCH', `/companies/${company.id}/numbering`, { yearlyReset: true, nextNumber: 51 });
    // As if the counter was last set last year.
    await prisma.numberSequence.updateMany({ where: { companyId: company.id, docType: 'INVOICE' }, data: { lastResetYear: new Date().getFullYear() - 1 } });

    const before = (await call<NumberingDto>('GET', `/companies/${company.id}/numbering`)).body;
    expect(before.nextNumber).toBe(1);
    const changed = (await call<NumberingDto>('PATCH', `/companies/${company.id}/numbering`, { digits: 5 })).body;
    expect(changed.nextNumber).toBe(1);
    expect(changed.preview).toBe(`INV-${new Date().getFullYear()}-00001`);
  });

  it('the preview skips a number already typed by hand', async () => {
    const company = (await call<CompanyDto>('POST', '/companies', { name: 'შპს ხელით' })).body;
    const own = (await call<CustomerDto>('POST', `/companies/${company.id}/customers`, { name: 'მყიდველი', taxId: '405006461' })).body;
    const typed = await call('POST', `/companies/${company.id}/invoices`, invoiceBody(undefined, { number: 'INV-0001', customerId: own.id }));
    expect(typed.status).toBe(201);
    expect((await call<NumberingDto>('GET', `/companies/${company.id}/numbering`)).body.preview).toBe('INV-0002');
  });
});

describe('documents that would contradict each other', () => {
  it('a finished invoice of 0 is refused, a draft of 0 is fine', async () => {
    const zero = await call<{ field: string }>('POST', `/companies/${companyId}/invoices`, invoiceBody([line(1000, 0)]));
    expect(zero.status).toBe(400);
    expect(zero.body.field).toBe('items');
    expect((await call('POST', `/companies/${companyId}/invoices`, invoiceBody([line(1000, 0)], { status: 'DRAFT' }))).status).toBe(201);
  });

  it('an invoice with an act cannot be changed, reopened or deleted until the act is deleted', async () => {
    const invoice = (await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, invoiceBody())).body;
    const act = (await call<{ id: number; number: string }>('POST', `/invoices/${invoice.id}/act`)).body;

    const edit = await call<{ error: string }>('PUT', `/invoices/${invoice.id}`, invoiceBody([line(5000, 10000)], { number: invoice.number }));
    expect(edit.status).toBe(409);
    expect(edit.body.error).toContain(`აქტი № ${act.number}`);
    expect((await call('PATCH', `/invoices/${invoice.id}/status`, { status: 'DRAFT' })).status).toBe(409);
    expect((await call('DELETE', `/invoices/${invoice.id}`)).status).toBe(409);
    // Marking it paid does not touch what the act says.
    expect((await call('PATCH', `/invoices/${invoice.id}/status`, { status: 'PAID' })).status).toBe(200);

    expect((await call('DELETE', `/acts/${act.id}`)).status).toBe(204);
    expect((await call('PUT', `/invoices/${invoice.id}`, invoiceBody([line(5000, 10000)], { number: invoice.number }))).status).toBe(200);
  });
});

describe('bank details on documents', () => {
  it('re-saving a document keeps the bank details after the account was deleted', async () => {
    const account = (
      await call<BankAccountDto>('POST', `/companies/${companyId}/bank-accounts`, { bankName: 'თიბისი', bankCode: 'TBCBGE22', iban: IBAN, currency: 'GEL' })
    ).body;
    const invoice = (await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, invoiceBody(undefined, { bankAccountId: account.id }))).body;
    expect(invoice.iban).toBe(IBAN);
    expect((await call('DELETE', `/bank-accounts/${account.id}`)).status).toBe(204);

    const resaved = await call<InvoiceDto>('PUT', `/invoices/${invoice.id}`, invoiceBody(undefined, { number: invoice.number, note: 'ახალი' }));
    expect(resaved.status).toBe(200);
    expect(resaved.body.bankAccountId).toBeNull();
    expect(resaved.body.iban).toBe(IBAN);
    expect(resaved.body.bankName).toBe('თიბისი');
  });
});

describe('quote conversion', () => {
  it('two clicks at once make only one invoice', async () => {
    const { status: _s, dueDate: _d, ...common } = invoiceBody();
    const quote = (await call<QuoteDto>('POST', `/companies/${companyId}/quotes`, { ...common, validUntil: null })).body;
    const results = await Promise.all([call('POST', `/quotes/${quote.id}/convert`), call('POST', `/quotes/${quote.id}/convert`)]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(await prisma.invoice.count({ where: { quoteId: quote.id } })).toBe(1);
  });
});

describe('product import', () => {
  it('a preview of 1500 rows with Georgian names fits in one request', async () => {
    const rows = Array.from({ length: 1500 }, (_, index) => ({
      row: index + 2,
      raw: { name: `სამშენებლო მასალა ნომერი ${index + 1} — ცემენტი`, unit: 'კგ', price: '12,50', currency: 'GEL', vatMode: 'ფასი მოიცავს დღგ-ს', note: 'შენიშვნა' },
    }));
    const response = await call<{ rows: unknown[] }>('POST', `/companies/${companyId}/products/import`, { rows, dryRun: true });
    expect(response.status).toBe(200);
    expect(response.body.rows).toHaveLength(1500);
  });
});

describe('restoring a backup from another computer', () => {
  it('uses the restored key at once, so the saved mail password stays readable', async () => {
    await call('PATCH', `/companies/${companyId}`, { smtpHost: 'smtp.example.ge', smtpPort: 587, smtpUser: 'a@b.ge', smtpPassword: 'პაროლი 1' });
    const backup = (await call<BackupFileDto>('POST', '/backups')).body;

    // This computer gets a different key, as if it were another machine.
    fs.writeFileSync(path.join(dataDir(), 'secret.key'), 'ab'.repeat(32));
    resetSecretCache();
    await call('PATCH', `/companies/${companyId}`, { smtpPassword: 'პაროლი 2' });

    const restored = await call('POST', `/backups/files/${backup.name}/restore`);
    expect(restored.status).toBe(200);
    const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    expect(decryptSecret(company.smtpPasswordEnc)).toBe('პაროლი 1');
    fs.rmSync(defaultBackupDir(), { recursive: true, force: true });
  });
});

describe('automatic backups that fail are shown in the app', () => {
  it('warns on every page until a backup succeeds again', async () => {
    // A file where the folder should be: the backup cannot be written there.
    const blocker = path.join(dataDir(), 'not-a-folder.txt');
    fs.writeFileSync(blocker, 'x');
    await prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1, backupDir: blocker }, update: { backupDir: blocker, lastAutoBackupAt: null } });
    await autoBackupTick();

    const settings = (await call<{ backupWarning: string | null }>('GET', '/settings')).body;
    expect(settings.backupWarning).toContain('ავტომატური სარეზერვო ასლი ვერ შეიქმნა');
    expect((await call<{ autoWarning: string | null }>('GET', '/backups')).body.autoWarning).toBe(settings.backupWarning);

    // Choosing a working folder retries at once and clears the warning.
    const fixed = await call<{ autoWarning: string | null }>('PUT', '/backups/dir', { dir: '' });
    expect(fixed.status).toBe(200);
    expect(fixed.body.autoWarning).toBeNull();
    expect((await call<{ backupWarning: string | null }>('GET', '/settings')).body.backupWarning).toBeNull();
    fs.rmSync(blocker, { force: true });
    fs.rmSync(defaultBackupDir(), { recursive: true, force: true });
  });
});

describe('a backup that would unpack into too much data', () => {
  it('is refused by its declared size before anything is unpacked', async () => {
    const backup = (await call<BackupFileDto>('POST', '/backups')).body;
    const zip = Buffer.from(fs.readFileSync(path.join(defaultBackupDir(), backup.name)));
    // Central directory entry of billio.db: say it unpacks to 4 GB.
    const name = Buffer.from('billio.db');
    for (let at = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); at >= 0; at = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), at + 4)) {
      const nameLength = zip.readUInt16LE(at + 28);
      if (zip.subarray(at + 46, at + 46 + nameLength).equals(name)) zip.writeUInt32LE(0xfffffff0, at + 24);
    }
    const response = await call<{ error: string }>('POST', '/backups/restore', new Uint8Array(zip));
    expect(response.status).toBe(400);
    expect(response.body.error).toContain('ძალიან დიდია');
    fs.rmSync(defaultBackupDir(), { recursive: true, force: true });
  });
});
