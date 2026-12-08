import {
  addDaysIso,
  DEFAULT_EMAIL_TEMPLATES,
  toIsoDate,
  type CompanyDto,
  type CustomerDto,
  type EmailDraftDto,
  type EmailLogDto,
  type EmailTemplateDto,
  type InvoiceDto,
  type InvoiceInput,
  type RemindersDto,
} from '@billio/shared';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { header, mimeParts, startFakeSmtp, type FakeSmtp } from '../../scripts/fake-smtp.mjs';
import { prisma } from './db.ts';
import { closePdfBrowser } from './document/pdf.ts';
import { mailErrorMessage } from './services/mailer.ts';
import { decryptSecret, encryptSecret } from './services/secret.ts';
import { useTestApi } from './test/helpers.ts';

const { call } = useTestApi();
const today = toIsoDate(new Date());
const ACCOUNT = { user: 'billing@gravita.ge', password: 'სწორი პაროლი 123' };

let smtp: FakeSmtp;
let companyId: number;
let customer: CustomerDto;

beforeAll(async () => {
  smtp = await startFakeSmtp(ACCOUNT);
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'შპს გრავიტა' })).body.id;
  customer = (
    await call<CustomerDto>('POST', `/companies/${companyId}/customers`, {
      name: 'შპს ალფა',
      taxId: '405006461',
      address: 'თბილისი',
      email: 'buh@alfa.ge',
    })
  ).body;
});

afterAll(async () => {
  await smtp.close();
  await closePdfBrowser();
});

async function configureSmtp(password = ACCOUNT.password) {
  const response = await call<CompanyDto>('PATCH', `/companies/${companyId}`, {
    smtpHost: '127.0.0.1',
    smtpPort: smtp.port,
    smtpUser: ACCOUNT.user,
    smtpPassword: password,
    smtpFromName: 'გრავიტა ბუღალტერია',
  });
  expect(response.status).toBe(200);
  return response.body;
}

function invoiceBody(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    status: 'SENT',
    number: null,
    date: today,
    dueDate: addDaysIso(today, 10),
    customerId: customer.id,
    bankAccountId: null,
    currency: 'GEL',
    vatMode: 'INCLUDED',
    language: 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: '',
    deliveryTerms: '',
    note: '',
    items: [{ productId: null, name: 'კონსულტაცია', unit: 'საათი', quantity: 2000, unitPrice: 36000, discountType: null, discountValue: 0 }],
    ...overrides,
  };
}

async function createInvoice(overrides: Partial<InvoiceInput> = {}) {
  const response = await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, invoiceBody(overrides));
  expect(response.status).toBe(201);
  return response.body;
}

async function pdfText(data: Buffer): Promise<string> {
  const pdf = await getDocument({ data: new Uint8Array(data), disableFontFace: true, useSystemFonts: false }).promise;
  let text = '';
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    text += content.items.map((item) => ('str' in item ? item.str : '')).join('');
  }
  await pdf.destroy();
  return text.replace(/\s+/g, '');
}

describe('mail settings', () => {
  it('are empty for a new company', async () => {
    const company = (await call<CompanyDto>('GET', `/companies/${companyId}`)).body;
    expect(company).toMatchObject({ smtpHost: '', smtpPort: null, smtpUser: '', smtpFromName: '', smtpPasswordSet: false });
  });

  it('keep the password encrypted and never send it back', async () => {
    const company = await configureSmtp();
    expect(company.smtpPasswordSet).toBe(true);
    expect(JSON.stringify(company)).not.toContain(ACCOUNT.password);
    expect(company).not.toHaveProperty('smtpPassword');
    expect(company).not.toHaveProperty('smtpPasswordEnc');

    const stored = (await prisma.company.findUniqueOrThrow({ where: { id: companyId } })).smtpPasswordEnc;
    expect(stored).toMatch(/^v1:/);
    expect(stored).not.toContain(ACCOUNT.password);
    expect(decryptSecret(stored)).toBe(ACCOUNT.password);
  });

  it('changing other fields keeps the password; an empty password removes it', async () => {
    await call('PATCH', `/companies/${companyId}`, { smtpFromName: 'სხვა სახელი' });
    expect((await prisma.company.findUniqueOrThrow({ where: { id: companyId } })).smtpPasswordEnc).not.toBe('');

    const cleared = (await call<CompanyDto>('PATCH', `/companies/${companyId}`, { smtpPassword: '' })).body;
    expect(cleared.smtpPasswordSet).toBe(false);
    await configureSmtp();
  });

  it('reject a bad port or server address', async () => {
    const port = await call<{ field: string }>('PATCH', `/companies/${companyId}`, { smtpPort: 70000 });
    expect(port.status).toBe(400);
    expect(port.body.field).toBe('smtpPort');
    const host = await call<{ field: string }>('PATCH', `/companies/${companyId}`, { smtpHost: 'smtp gmail.com' });
    expect(host.status).toBe(400);
    expect(host.body.field).toBe('smtpHost');
  });
});

describe('secret encryption', () => {
  it('gives a different text each time and detects tampering', () => {
    const a = encryptSecret('პაროლი');
    const b = encryptSecret('პაროლი');
    expect(a).not.toBe(b);
    expect(decryptSecret(a)).toBe('პაროლი');
    const tampered = a.slice(0, -4) + (a.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(decryptSecret(tampered)).toBeNull();
    expect(decryptSecret('plain text')).toBeNull();
  });
});

describe('test email', () => {
  it('arrives at the given address from the company account', async () => {
    const before = smtp.messages.length;
    const response = await call('POST', `/companies/${companyId}/smtp/test`, { to: 'me@gravita.ge' });
    expect(response.status).toBe(200);
    const message = smtp.messages[before]!;
    expect(message.from).toBe(ACCOUNT.user);
    expect(message.to).toEqual(['me@gravita.ge']);
    expect(header(message.raw, 'Subject')).toBe('Billio: სატესტო მეილი');
    expect(header(message.raw, 'From')).toBe('გრავიტა ბუღალტერია <billing@gravita.ge>');
    const text = mimeParts(message.raw).find((part) => part.contentType === 'text/plain')!.body.toString('utf8');
    expect(text).toContain('ეს სატესტო მეილია Billio-დან');
  });

  it('a wrong password gives a clear message', async () => {
    await configureSmtp('არასწორი');
    const response = await call<{ error: string }>('POST', `/companies/${companyId}/smtp/test`, { to: 'me@gravita.ge' });
    expect(response.status).toBe(502);
    expect(response.body.error).toContain('მომხმარებელი ან პაროლი არ მიიღო');
    await configureSmtp();
  });

  it('a closed port gives a clear message', { timeout: 30_000 }, async () => {
    await call('PATCH', `/companies/${companyId}`, { smtpPort: 1 });
    const response = await call<{ error: string }>('POST', `/companies/${companyId}/smtp/test`, { to: 'me@gravita.ge' });
    expect(response.status).toBe(502);
    expect(response.body.error).toMatch(/კავშირი არ მიიღო|კავშირი გაწყდა|არ პასუხობს/);
    await configureSmtp();
  });

  it('asks for the settings when they are missing, and for a valid address', async () => {
    const other = (await call<CompanyDto>('POST', '/companies', { name: 'შპს ცარიელი' })).body;
    const missing = await call<{ error: string }>('POST', `/companies/${other.id}/smtp/test`, { to: 'me@gravita.ge' });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toContain('მეილის პარამეტრები');
    const invalid = await call('POST', `/companies/${companyId}/smtp/test`, { to: 'not-an-email' });
    expect(invalid.status).toBe(400);
  });
});

describe('mail error messages', () => {
  const settings = { host: 'smtp.example.ge', port: 587 };
  it('explain each kind of failure', () => {
    expect(mailErrorMessage({ code: 'EAUTH', responseCode: 535 }, settings)).toContain('პაროლი');
    expect(mailErrorMessage({ code: 'EDNS', message: 'getaddrinfo ENOTFOUND smtp.example.ge' }, settings)).toContain('ვერ მოიძებნა');
    expect(mailErrorMessage({ code: 'ESOCKET', message: 'connect ECONNREFUSED 1.2.3.4:587' }, settings)).toContain('კავშირი არ მიიღო');
    expect(mailErrorMessage({ code: 'ETIMEDOUT', message: 'Connection timeout' }, settings)).toContain('არ პასუხობს');
    expect(mailErrorMessage({ code: 'ESOCKET', message: 'ssl3_get_record:wrong version number' }, settings)).toContain('465');
    expect(mailErrorMessage({ code: 'EENVELOPE', response: '550 No such user' }, settings)).toContain('550 No such user');
    expect(mailErrorMessage(new Error('something odd'), settings)).toContain('something odd');
  });
});

describe('email templates', () => {
  it('start as the standard Georgian and English texts', async () => {
    const list = (await call<EmailTemplateDto[]>('GET', `/companies/${companyId}/email-templates`)).body;
    expect(list).toHaveLength(4);
    const reminderEn = list.find((t) => t.kind === 'REMINDER' && t.language === 'EN')!;
    expect(reminderEn).toMatchObject({ ...DEFAULT_EMAIL_TEMPLATES.REMINDER.EN, isDefault: true });
  });

  it('can be changed and reset', async () => {
    const saved = await call<EmailTemplateDto>('PUT', `/companies/${companyId}/email-templates/INVOICE/KA`, {
      subject: 'ანგარიში {ინვოისი}',
      body: '{მყიდველი}, თანხა {თანხა}, ვადა {ვადა}. {გამყიდველი}',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.isDefault).toBe(false);
    const list = (await call<EmailTemplateDto[]>('GET', `/companies/${companyId}/email-templates`)).body;
    expect(list.find((t) => t.kind === 'INVOICE' && t.language === 'KA')).toMatchObject({ subject: 'ანგარიში {ინვოისი}', isDefault: false });

    expect((await call('PUT', `/companies/${companyId}/email-templates/INVOICE/KA`, { subject: '', body: 'x' })).status).toBe(400);
    expect((await call('PUT', `/companies/${companyId}/email-templates/OTHER/KA`, { subject: 'a', body: 'b' })).status).toBe(400);
  });
});

describe('preparing an email', () => {
  it('fills the template with the invoice, using the customer address', async () => {
    const invoice = await createInvoice();
    const draft = (await call<EmailDraftDto>('GET', `/invoices/${invoice.id}/email-draft`)).body;
    expect(draft).toMatchObject({
      kind: 'INVOICE',
      language: 'KA',
      to: 'buh@alfa.ge',
      subject: `ანგარიში ${invoice.number}`,
      body: `შპს ალფა, თანხა 720.00 ₾, ვადა ${addDaysIso(today, 10).split('-').reverse().join('.')}. შპს გრავიტა`,
      attachmentName: `Invoice_${invoice.number}_შპს ალფა.pdf`,
    });
  });

  it('an English invoice gets the English text; the language can be chosen', async () => {
    const invoice = await createInvoice({ language: 'EN', dueDate: null });
    const english = (await call<EmailDraftDto>('GET', `/invoices/${invoice.id}/email-draft`)).body;
    expect(english.language).toBe('EN');
    expect(english.subject).toBe(`Invoice No. ${invoice.number} from შპს გრავიტა`);
    expect(english.body).toContain('Payment is due by —.');
    const georgian = (await call<EmailDraftDto>('GET', `/invoices/${invoice.id}/email-draft?language=KA`)).body;
    expect(georgian.language).toBe('KA');
  });

  it('a reminder asks for the amount still unpaid', async () => {
    const invoice = await createInvoice();
    await call('POST', `/invoices/${invoice.id}/payments`, { date: today, amount: 20000 });
    const draft = (await call<EmailDraftDto>('GET', `/invoices/${invoice.id}/email-draft?kind=REMINDER`)).body;
    expect(draft.subject).toBe(`შეხსენება: ინვოისი № ${invoice.number}`);
    expect(draft.body).toContain('დარჩენილი თანხა: 520.00 ₾');
  });

  it('refuses an unfinished draft and a deleted invoice', async () => {
    const unfinished = await createInvoice({ status: 'DRAFT', customerId: null, items: [] });
    const response = await call<{ error: string }>('GET', `/invoices/${unfinished.id}/email-draft`);
    expect(response.status).toBe(409);
    // A draft with a line still at quantity 0: the same rule as finishing it from the list.
    const zeroLine = await createInvoice({
      status: 'DRAFT',
      items: [
        ...invoiceBody().items,
        { productId: null, name: 'დასაზუსტებელი', unit: '', quantity: 0, unitPrice: 1000, discountType: null, discountValue: 0 },
      ],
    });
    expect((await call('GET', `/invoices/${zeroLine.id}/email-draft`)).status).toBe(409);
    expect((await call('POST', `/invoices/${zeroLine.id}/email`, { kind: 'INVOICE', to: 'buh@alfa.ge', subject: 'ა', body: 'ბ' })).status).toBe(409);
    const deleted = await createInvoice();
    await call('DELETE', `/invoices/${deleted.id}`);
    expect((await call('GET', `/invoices/${deleted.id}/email-draft`)).status).toBe(404);
  });
});

describe('sending an invoice', () => {
  it('sends the edited text with the PDF, marks a draft as sent and logs it', async () => {
    const invoice = await createInvoice({ status: 'DRAFT' });
    expect(invoice.sentAt).toBeNull();
    const before = smtp.messages.length;

    const response = await call<InvoiceDto>('POST', `/invoices/${invoice.id}/email`, {
      kind: 'INVOICE',
      to: 'buh@alfa.ge, director@alfa.ge',
      subject: `ინვოისი № ${invoice.number} — შეცვლილი`,
      body: 'გამარჯობა!\nგიგზავნით ინვოისს.\n.\nწერტილიანი ხაზიც გადის.',
    });
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('SENT');
    expect(response.body.sentAt).not.toBeNull();

    const message = smtp.messages[before]!;
    expect(message.to).toEqual(['buh@alfa.ge', 'director@alfa.ge']);
    expect(header(message.raw, 'Subject')).toBe(`ინვოისი № ${invoice.number} — შეცვლილი`);
    const parts = mimeParts(message.raw);
    // Line endings depend on the transfer encoding; the text itself, including a line with only a dot, must survive.
    expect(parts.find((part) => part.contentType === 'text/plain')!.body.toString('utf8').replace(/\r\n/g, '\n')).toBe(
      'გამარჯობა!\nგიგზავნით ინვოისს.\n.\nწერტილიანი ხაზიც გადის.',
    );
    const pdf = parts.find((part) => part.contentType === 'application/pdf')!;
    expect(pdf.filename).toBe(`Invoice_${invoice.number}_შპს ალფა.pdf`);
    expect(pdf.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const text = await pdfText(pdf.body);
    expect(text).toContain(invoice.number);
    expect(text).toContain('720.00');

    const logs = (await call<EmailLogDto[]>('GET', `/invoices/${invoice.id}/emails`)).body;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ kind: 'INVOICE', recipient: 'buh@alfa.ge, director@alfa.ge', success: true, error: '' });
  });

  it('a paid invoice stays paid when emailed again', async () => {
    const invoice = await createInvoice();
    await call('POST', `/invoices/${invoice.id}/payments`, { date: today, amount: invoice.total });
    const response = await call<InvoiceDto>('POST', `/invoices/${invoice.id}/email`, { kind: 'INVOICE', to: 'buh@alfa.ge', subject: 'ა', body: 'ბ' });
    expect(response.body.status).toBe('PAID');
    expect(response.body.sentAt).not.toBeNull();
  });

  it('a failed send keeps the status, explains why and is logged', async () => {
    const invoice = await createInvoice({ status: 'DRAFT' });
    await configureSmtp('არასწორი');
    const response = await call<{ error: string }>('POST', `/invoices/${invoice.id}/email`, { kind: 'INVOICE', to: 'buh@alfa.ge', subject: 'ა', body: 'ბ' });
    await configureSmtp();
    expect(response.status).toBe(502);
    expect(response.body.error).toContain('პაროლი');

    const after = (await call<InvoiceDto>('GET', `/invoices/${invoice.id}`)).body;
    expect(after.status).toBe('DRAFT');
    expect(after.sentAt).toBeNull();
    const logs = (await call<EmailLogDto[]>('GET', `/invoices/${invoice.id}/emails`)).body;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ success: false });
    expect(logs[0]!.error).toContain('პაროლი');
  });

  it('checks the recipients before sending', async () => {
    const invoice = await createInvoice();
    const before = smtp.messages.length;
    const wrong = await call<{ error: string; field: string }>('POST', `/invoices/${invoice.id}/email`, {
      kind: 'INVOICE',
      to: 'buh@alfa.ge, wrong-address',
      subject: 'ა',
      body: 'ბ',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body).toMatchObject({ field: 'to', error: 'არასწორი მისამართი: wrong-address' });
    expect((await call('POST', `/invoices/${invoice.id}/email`, { kind: 'INVOICE', to: '  ', subject: 'ა', body: 'ბ' })).status).toBe(400);
    expect(smtp.messages.length).toBe(before);
  });
});

describe('reminders', () => {
  it('list invoices due within 3 days and overdue ones, never drafts or paid ones', async () => {
    const dueSoon = await createInvoice({ dueDate: addDaysIso(today, 2) });
    const dueToday = await createInvoice({ dueDate: today });
    const overdue = await createInvoice({ date: addDaysIso(today, -20), dueDate: addDaysIso(today, -5) });
    const later = await createInvoice({ dueDate: addDaysIso(today, 4) });
    const draftOverdue = await createInvoice({ status: 'DRAFT', date: addDaysIso(today, -20), dueDate: addDaysIso(today, -5) });
    const paidOverdue = await createInvoice({ date: addDaysIso(today, -20), dueDate: addDaysIso(today, -5) });
    await call('POST', `/invoices/${paidOverdue.id}/payments`, { date: today, amount: paidOverdue.total });

    const lists = (await call<RemindersDto>('GET', `/companies/${companyId}/reminders`)).body;
    const soonIds = lists.dueSoon.map((item) => item.id);
    const overdueIds = lists.overdue.map((item) => item.id);
    expect(soonIds).toContain(dueSoon.id);
    expect(soonIds).toContain(dueToday.id);
    expect(soonIds.indexOf(dueToday.id)).toBeLessThan(soonIds.indexOf(dueSoon.id));
    expect(overdueIds).toContain(overdue.id);
    for (const id of [later.id, draftOverdue.id, paidOverdue.id]) {
      expect(soonIds).not.toContain(id);
      expect(overdueIds).not.toContain(id);
    }
    expect(lists.overdue.find((item) => item.id === overdue.id)).toMatchObject({ displayStatus: 'OVERDUE', remaining: 72000, lastReminderAt: null });
  });

  it('a reminder is sent only on request, keeps the status and shows in the list', async () => {
    const overdue = await createInvoice({ date: addDaysIso(today, -20), dueDate: addDaysIso(today, -1) });
    const draft = (await call<EmailDraftDto>('GET', `/invoices/${overdue.id}/email-draft?kind=REMINDER`)).body;
    const response = await call<InvoiceDto>('POST', `/invoices/${overdue.id}/email`, { kind: 'REMINDER', to: draft.to, subject: draft.subject, body: draft.body });
    expect(response.status).toBe(200);
    expect(response.body.displayStatus).toBe('OVERDUE');
    expect(response.body.sentAt).toBeNull();

    const lists = (await call<RemindersDto>('GET', `/companies/${companyId}/reminders`)).body;
    expect(lists.overdue.find((item) => item.id === overdue.id)!.lastReminderAt).not.toBeNull();
    const logs = (await call<EmailLogDto[]>('GET', `/invoices/${overdue.id}/emails`)).body;
    expect(logs[0]).toMatchObject({ kind: 'REMINDER', success: true });
  });

  it('no reminder for a draft', async () => {
    const draft = await createInvoice({ status: 'DRAFT' });
    expect((await call('GET', `/invoices/${draft.id}/email-draft?kind=REMINDER`)).status).toBe(409);
    expect((await call('POST', `/invoices/${draft.id}/email`, { kind: 'REMINDER', to: 'buh@alfa.ge', subject: 'ა', body: 'ბ' })).status).toBe(409);
  });
});
