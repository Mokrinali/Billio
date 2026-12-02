import fs from 'node:fs';
import path from 'node:path';
import type { BankAccountDto, CompanyDto, CompanyListItem, NumberingDto, TermTemplateDto } from '@billio/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { uploadsDir } from './paths.ts';
import { useTestApi } from './test/helpers.ts';

const { call, state } = useTestApi();

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const SVG = new TextEncoder().encode('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
const GIF = new TextEncoder().encode('GIF89a......');

function storedFile(url: string | null): string {
  expect(url).toMatch(/^\/api\/files\/company-\d+\//);
  return path.join(uploadsDir(), url!.replace('/api/files/', ''));
}

describe('two companies', () => {
  let a: CompanyDto;
  let b: CompanyDto;

  it('creates companies; the first one becomes active', async () => {
    const createdA = await call<CompanyDto>('POST', '/companies', { name: 'შპს ალფა' });
    const createdB = await call<CompanyDto>('POST', '/companies', { name: 'შპს ბეტა' });
    expect(createdA.status).toBe(201);
    expect(createdB.status).toBe(201);
    a = createdA.body;
    b = createdB.body;

    const list = await call<CompanyListItem[]>('GET', '/companies');
    expect(list.body.map((c) => c.name)).toEqual(['შპს ალფა', 'შპს ბეტა']);
    expect((await call('GET', '/settings')).body).toEqual({ activeCompanyId: a.id, backupWarning: null });
  });

  it('changes one requisite at a time without touching the others', async () => {
    await call('PATCH', `/companies/${a.id}`, { taxId: '404988554' });
    await call('PATCH', `/companies/${a.id}`, { address: 'თბილისი, აღმაშენებლის 129' });
    const updated = await call<CompanyDto>('PATCH', `/companies/${a.id}`, { phone: '+995 32 2 35 72 72' });
    expect(updated.body).toMatchObject({
      name: 'შპს ალფა',
      taxId: '404988554',
      address: 'თბილისი, აღმაშენებლის 129',
      phone: '+995 32 2 35 72 72',
      website: '',
      email: '',
    });

    await call('PATCH', `/companies/${b.id}`, { taxId: '205123456', website: 'www.beta.ge' });
    const other = await call<CompanyDto>('GET', `/companies/${b.id}`);
    expect(other.body).toMatchObject({ taxId: '205123456', website: 'www.beta.ge', address: '', phone: '' });
  });

  it('checks the company tax ID like a customer one (empty is allowed)', async () => {
    const short = await call<{ error: string; field: string }>('PATCH', `/companies/${b.id}`, { taxId: '1234' });
    expect(short.status).toBe(400);
    expect(short.body.error).toContain('9 ციფრი');
    const letters = await call<{ error: string }>('PATCH', `/companies/${b.id}`, { taxId: '20512345A' });
    expect(letters.status).toBe(400);
    expect((await call<CompanyDto>('GET', `/companies/${b.id}`)).body.taxId).toBe('205123456');

    const spaced = await call<CompanyDto>('PATCH', `/companies/${b.id}`, { taxId: '010 010 123 45' });
    expect(spaced.body.taxId).toBe('01001012345');
    const cleared = await call<CompanyDto>('PATCH', `/companies/${b.id}`, { taxId: '' });
    expect(cleared.body.taxId).toBe('');
    await call('PATCH', `/companies/${b.id}`, { taxId: '205123456' });
  });

  it('gives each company its own logo', async () => {
    const logoA = await call<CompanyDto>('PUT', `/companies/${a.id}/images/logo`, PNG);
    const logoB = await call<CompanyDto>('PUT', `/companies/${b.id}/images/logo`, SVG);
    expect(logoA.status).toBe(200);
    expect(logoA.body.logoUrl).toMatch(new RegExp(`^/api/files/company-${a.id}/logo-\\d+\\.png$`));
    expect(logoB.body.logoUrl).toMatch(new RegExp(`^/api/files/company-${b.id}/logo-\\d+\\.svg$`));

    const served = await fetch(state.origin + logoB.body.logoUrl);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toContain('image/svg+xml');
    expect(served.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('replacing a logo removes the old file; deleting removes it too', async () => {
    const before = await call<CompanyDto>('GET', `/companies/${a.id}`);
    const oldFile = storedFile(before.body.logoUrl);
    expect(fs.existsSync(oldFile)).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 5));
    const replaced = await call<CompanyDto>('PUT', `/companies/${a.id}/images/logo`, SVG);
    const newFile = storedFile(replaced.body.logoUrl);
    expect(fs.existsSync(oldFile)).toBe(false);
    expect(fs.existsSync(newFile)).toBe(true);

    const removed = await call<CompanyDto>('DELETE', `/companies/${a.id}/images/logo`);
    expect(removed.body.logoUrl).toBeNull();
    expect(fs.existsSync(newFile)).toBe(false);

    await call('PUT', `/companies/${a.id}/images/logo`, PNG);
  });

  it('stores signature and stamp separately with the auto-insert switch', async () => {
    await call('PUT', `/companies/${a.id}/images/signature`, PNG);
    await call('PUT', `/companies/${a.id}/images/stamp`, SVG);
    const updated = await call<CompanyDto>('PATCH', `/companies/${a.id}`, { autoInsertSignature: true });
    expect(updated.body.signatureUrl).toContain('/signature-');
    expect(updated.body.stampUrl).toContain('/stamp-');
    expect(updated.body.autoInsertSignature).toBe(true);

    const other = await call<CompanyDto>('GET', `/companies/${b.id}`);
    expect(other.body).toMatchObject({ signatureUrl: null, stampUrl: null, autoInsertSignature: false });
  });

  it('keeps bank accounts per company with exactly one default', async () => {
    const first = await call<BankAccountDto>('POST', `/companies/${a.id}/bank-accounts`, {
      bankName: 'სს თიბისი ბანკი',
      bankCode: 'tbcbge22',
      iban: 'ge29 nb00 0000 0101 9049 17',
    });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ bankCode: 'TBCBGE22', iban: 'GE29NB0000000101904917', currency: 'GEL', isDefault: true });

    const second = await call<BankAccountDto>('POST', `/companies/${a.id}/bank-accounts`, {
      bankName: 'სს საქართველოს ბანკი',
      iban: 'GE29NB0000000101904917',
      currency: 'USD',
    });
    expect(second.body.isDefault).toBe(false);

    await call('PATCH', `/bank-accounts/${second.body.id}`, { isDefault: true });
    let list = await call<BankAccountDto[]>('GET', `/companies/${a.id}/bank-accounts`);
    expect(list.body.map((x) => x.isDefault)).toEqual([false, true]);

    await call('DELETE', `/bank-accounts/${second.body.id}`);
    list = await call<BankAccountDto[]>('GET', `/companies/${a.id}/bank-accounts`);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]!.isDefault).toBe(true);

    expect((await call<BankAccountDto[]>('GET', `/companies/${b.id}/bank-accounts`)).body).toEqual([]);
  });

  it('keeps numbering per company and previews the next number', async () => {
    const initial = await call<NumberingDto>('GET', `/companies/${a.id}/numbering`);
    expect(initial.body).toEqual({ prefix: 'INV-', nextNumber: 1, digits: 4, yearlyReset: false, preview: 'INV-0001' });

    // Yearly reset needs the year in the prefix, or next year's numbers would repeat this year's.
    const noYear = await call<{ error: string; field: string }>('PATCH', `/companies/${a.id}/numbering`, { yearlyReset: true });
    expect(noYear.status).toBe(400);
    expect(noYear.body.field).toBe('yearlyReset');
    expect(noYear.body.error).toContain('{YYYY}');

    const year = new Date().getFullYear();
    await call('PATCH', `/companies/${a.id}/numbering`, { prefix: 'INV-{YYYY}-' });
    await call('PATCH', `/companies/${a.id}/numbering`, { nextNumber: 132 });
    const updated = await call<NumberingDto>('PATCH', `/companies/${a.id}/numbering`, { yearlyReset: true });
    expect(updated.body).toEqual({ prefix: 'INV-{YYYY}-', nextNumber: 132, digits: 4, yearlyReset: true, preview: `INV-${year}-0132` });

    const removeYear = await call<{ field: string }>('PATCH', `/companies/${a.id}/numbering`, { prefix: 'INV-' });
    expect(removeYear.status).toBe(400);
    expect(removeYear.body.field).toBe('prefix');

    const other = await call<NumberingDto>('GET', `/companies/${b.id}/numbering`);
    expect(other.body.preview).toBe('INV-0001');
  });

  it('seeds payment terms and accepts only own terms as default', async () => {
    const termsA = await call<TermTemplateDto[]>('GET', `/companies/${a.id}/term-templates?kind=PAYMENT`);
    const termsB = await call<TermTemplateDto[]>('GET', `/companies/${b.id}/term-templates?kind=PAYMENT`);
    expect(termsA.body.map((t) => t.title)).toEqual(['100% ავანსი', '50% ავანსი / 50% მიწოდებისას', 'გადახდა 10 დღეში']);
    expect(a.defaultPaymentTermId).toBe(termsA.body[0]!.id);

    const ok = await call<CompanyDto>('PATCH', `/companies/${a.id}`, { defaultPaymentTermId: termsA.body[2]!.id });
    expect(ok.body.defaultPaymentTermId).toBe(termsA.body[2]!.id);

    const foreign = await call('PATCH', `/companies/${a.id}`, { defaultPaymentTermId: termsB.body[0]!.id });
    expect(foreign.status).toBe(400);
  });

  it('saves template, color and defaults', async () => {
    const updated = await call<CompanyDto>('PATCH', `/companies/${b.id}`, {
      invoiceTemplate: 'color',
      accentColor: '#1d3e7a',
      defaultCurrency: 'USD',
      defaultVatMode: 'ADDED',
      defaultLanguage: 'BILINGUAL',
    });
    expect(updated.body).toMatchObject({
      invoiceTemplate: 'color',
      accentColor: '#1D3E7A',
      defaultCurrency: 'USD',
      defaultVatMode: 'ADDED',
      defaultLanguage: 'BILINGUAL',
    });
    const other = await call<CompanyDto>('GET', `/companies/${a.id}`);
    expect(other.body).toMatchObject({ invoiceTemplate: 'classic', accentColor: '#0F6B5C', defaultCurrency: 'GEL' });
  });

  it('switches the active company', async () => {
    expect((await call('PUT', '/settings/active-company', { companyId: b.id })).body).toEqual({ activeCompanyId: b.id, backupWarning: null });
    expect((await call('GET', '/settings')).body).toEqual({ activeCompanyId: b.id, backupWarning: null });
    expect((await call('PUT', '/settings/active-company', { companyId: 99999 })).status).toBe(404);
  });

  it('after all changes the two companies are still fully separate', async () => {
    const [ca, cb] = await Promise.all([
      call<CompanyDto>('GET', `/companies/${a.id}`),
      call<CompanyDto>('GET', `/companies/${b.id}`),
    ]);
    expect(ca.body.name).toBe('შპს ალფა');
    expect(cb.body.name).toBe('შპს ბეტა');
    expect(ca.body.taxId).not.toBe(cb.body.taxId);
    expect(ca.body.logoUrl).toContain(`company-${a.id}/`);
    expect(cb.body.logoUrl).toContain(`company-${b.id}/`);
  });

  it('deleting the active company removes its files and activates another', async () => {
    const before = await call<CompanyDto>('GET', `/companies/${b.id}`);
    const logo = storedFile(before.body.logoUrl);
    expect(fs.existsSync(logo)).toBe(true);

    expect((await call('DELETE', `/companies/${b.id}`)).status).toBe(204);
    expect(fs.existsSync(path.dirname(logo))).toBe(false);
    expect((await call('GET', `/companies/${b.id}`)).status).toBe(404);
    expect((await call('GET', '/settings')).body).toEqual({ activeCompanyId: a.id, backupWarning: null });
  });
});

describe('validation', () => {
  let id: number;

  beforeAll(async () => {
    id = (await call<CompanyDto>('POST', '/companies', { name: 'ვალიდაცია' })).body.id;
  });

  it.each([
    [{ name: '   ' }, 'name'],
    [{ email: 'not-an-email' }, 'email'],
    [{ accentColor: 'green' }, 'accentColor'],
    [{ defaultCurrency: 'GBP' }, 'defaultCurrency'],
    [{ invoiceTemplate: 'fancy' }, 'invoiceTemplate'],
  ])('rejects %j', async (patch, field) => {
    const result = await call<{ error: string; field?: string }>('PATCH', `/companies/${id}`, patch);
    expect(result.status).toBe(400);
    expect(result.body.field).toBe(field);
    expect(result.body.error).toBeTruthy();
  });

  it('rejects unknown fields', async () => {
    const result = await call<{ error: string }>('PATCH', `/companies/${id}`, { smtpPasswordEnc: 'x' });
    expect(result.status).toBe(400);
  });

  it('accepts an empty email', async () => {
    expect((await call('PATCH', `/companies/${id}`, { email: '' })).status).toBe(200);
  });

  it('rejects files that are not PNG, JPG or SVG', async () => {
    const result = await call<{ error: string }>('PUT', `/companies/${id}/images/logo`, GIF);
    expect(result.status).toBe(400);
    expect(result.body.error).toContain('PNG');
  });

  it('rejects files over 2 MB', async () => {
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set(PNG);
    expect((await call('PUT', `/companies/${id}/images/logo`, big)).status).toBe(413);
  });

  it('rejects an unknown image kind', async () => {
    expect((await call('PUT', `/companies/${id}/images/avatar`, PNG)).status).toBe(404);
  });

  it('rejects an invalid IBAN', async () => {
    const result = await call<{ field?: string }>('POST', `/companies/${id}/bank-accounts`, {
      bankName: 'ბანკი',
      iban: 'GE28NB0000000101904917',
    });
    expect(result.status).toBe(400);
    expect(result.body.field).toBe('iban');
  });

  it.each([
    [{ nextNumber: 0 }, 'nextNumber'],
    [{ nextNumber: 1.5 }, 'nextNumber'],
    [{ digits: 9 }, 'digits'],
    [{ prefix: 'X'.repeat(21) }, 'prefix'],
  ])('rejects numbering %j', async (patch, field) => {
    const result = await call<{ field?: string }>('PATCH', `/companies/${id}/numbering`, patch);
    expect(result.status).toBe(400);
    expect(result.body.field).toBe(field);
  });

  it('fills {YYYY} in the prefix with the current year', async () => {
    const result = await call<NumberingDto>('PATCH', `/companies/${id}/numbering`, { prefix: 'INV-{YYYY}-' });
    expect(result.body.prefix).toBe('INV-{YYYY}-');
    expect(result.body.preview).toBe(`INV-${new Date().getFullYear()}-0001`);
  });

  it('serves only files the server created', async () => {
    const response = await fetch(state.base + '/files/..%2F..%2Fdata/billio.db');
    expect(response.status).toBe(404);
  });
});
