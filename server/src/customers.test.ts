import type { CompanyDto, CustomerDto, DuplicateTaxIdBody } from '@billio/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from './db.ts';
import { useTestApi } from './test/helpers.ts';

const { call } = useTestApi();

let companyId: number;
let otherCompanyId: number;

const customer = (overrides: Partial<Record<string, unknown>> = {}) => ({
  name: 'შპს ტოიოტა ცენტრი თეგეტა',
  taxId: '405006461',
  address: 'თბილისი, აღმაშენებლის 129',
  ...overrides,
});

beforeAll(async () => {
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'გამყიდველი' })).body.id;
  otherCompanyId = (await call<CompanyDto>('POST', '/companies', { name: 'სხვა გამყიდველი' })).body.id;
});

describe('create and validate', () => {
  it('creates a customer with all fields', async () => {
    const result = await call<CustomerDto>(
      'POST',
      `/companies/${companyId}/customers`,
      customer({ phone: '+995 555 12 34 56', email: 'info@tegeta.ge', contactPerson: 'გიორგი', note: 'VIP' }),
    );
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({
      name: 'შპს ტოიოტა ცენტრი თეგეტა',
      taxId: '405006461',
      phone: '+995 555 12 34 56',
      email: 'info@tegeta.ge',
      contactPerson: 'გიორგი',
      note: 'VIP',
      archived: false,
      invoiceCount: 0,
    });
  });

  it('accepts an 11-digit personal number and strips spaces', async () => {
    const result = await call<CustomerDto>('POST', `/companies/${companyId}/customers`, {
      name: 'ნინო ბერიძე',
      taxId: '010 010 123 45',
    });
    expect(result.status).toBe(201);
    expect(result.body.taxId).toBe('01001012345');
  });

  it.each([
    ['', 'სავალდებულოა'],
    ['40500646', '9 ციფრი'],
    ['4050064612', '9 ციფრი'],
    ['40500646A', 'მხოლოდ ციფრებს'],
  ])('does not save tax ID %j', async (taxId, message) => {
    const before = await call<CustomerDto[]>('GET', `/companies/${companyId}/customers`);
    const result = await call<{ error: string; field: string }>(
      'POST',
      `/companies/${companyId}/customers`,
      customer({ name: 'ცუდი კოდი', taxId }),
    );
    expect(result.status).toBe(400);
    expect(result.body.field).toBe('taxId');
    expect(result.body.error).toContain(message);
    const after = await call<CustomerDto[]>('GET', `/companies/${companyId}/customers`);
    expect(after.body).toHaveLength(before.body.length);
  });

  it('requires a name and a valid email', async () => {
    expect((await call<{ field: string }>('POST', `/companies/${companyId}/customers`, customer({ name: ' ' }))).body.field).toBe('name');
    expect(
      (await call<{ field: string }>('POST', `/companies/${companyId}/customers`, customer({ taxId: '205000001', email: 'x@' }))).body
        .field,
    ).toBe('email');
  });
});

describe('duplicate tax ID', () => {
  it('warns and does not save without confirmation', async () => {
    const result = await call<DuplicateTaxIdBody>('POST', `/companies/${companyId}/customers`, customer({ name: 'ორეული' }));
    expect(result.status).toBe(409);
    expect(result.body.field).toBe('taxId');
    expect(result.body.duplicate.name).toBe('შპს ტოიოტა ცენტრი თეგეტა');
    const list = await call<CustomerDto[]>('GET', `/companies/${companyId}/customers?q=ორეული`);
    expect(list.body).toHaveLength(0);
  });

  it('saves after confirmation', async () => {
    const result = await call<CustomerDto>(
      'POST',
      `/companies/${companyId}/customers`,
      customer({ name: 'ორეული', confirmDuplicate: true }),
    );
    expect(result.status).toBe(201);
  });

  it('does not warn across companies', async () => {
    const result = await call<CustomerDto>('POST', `/companies/${otherCompanyId}/customers`, customer());
    expect(result.status).toBe(201);
  });

  it('warns when an edit takes another customer\'s code, but not when the code stays the same', async () => {
    const created = await call<CustomerDto>('POST', `/companies/${companyId}/customers`, {
      name: 'შპს ახალი',
      taxId: '206111222',
    });
    const conflict = await call('PATCH', `/customers/${created.body.id}`, { taxId: '405006461' });
    expect(conflict.status).toBe(409);
    const sameCode = await call('PATCH', `/customers/${created.body.id}`, { taxId: '206111222', address: 'ქუთაისი' });
    expect(sameCode.status).toBe(200);
  });
});

describe('search', () => {
  it('finds by partial name', async () => {
    const result = await call<CustomerDto[]>('GET', `/companies/${companyId}/customers?q=${encodeURIComponent('ტოიოტა')}`);
    expect(result.body.map((c) => c.name)).toEqual(['შპს ტოიოტა ცენტრი თეგეტა']);
  });

  it('finds by partial tax ID, also when typed with spaces', async () => {
    expect((await call<CustomerDto[]>('GET', `/companies/${companyId}/customers?q=0064`)).body.map((c) => c.taxId)).toEqual([
      '405006461',
      '405006461',
    ]);
    expect((await call<CustomerDto[]>('GET', `/companies/${companyId}/customers?q=${encodeURIComponent('010 010')}`)).body).toHaveLength(1);
  });

  it('is case-insensitive for Latin names', async () => {
    await call('POST', `/companies/${companyId}/customers`, { name: 'Wissol Petroleum', taxId: '204000111' });
    expect((await call<CustomerDto[]>('GET', `/companies/${companyId}/customers?q=wissol`)).body).toHaveLength(1);
  });

  it('treats % and _ as plain characters', async () => {
    expect((await call<CustomerDto[]>('GET', `/companies/${companyId}/customers?q=%25`)).body).toHaveLength(0);
    expect((await call<CustomerDto[]>('GET', `/companies/${companyId}/customers?q=_`)).body).toHaveLength(0);
  });

  it('lists only this company\'s customers, sorted by name', async () => {
    const own = await call<CustomerDto[]>('GET', `/companies/${companyId}/customers`);
    expect(own.body.every((c) => c.companyId === companyId)).toBe(true);
    const names = own.body.map((c) => c.name);
    expect(names).toEqual([...names].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
    const other = await call<CustomerDto[]>('GET', `/companies/${otherCompanyId}/customers`);
    expect(other.body).toHaveLength(1);
  });
});

describe('edit, delete and archive', () => {
  it('edits fields', async () => {
    const created = await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'რედაქტირება', taxId: '207000001' });
    const updated = await call<CustomerDto>('PATCH', `/customers/${created.body.id}`, { phone: '555', contactPerson: 'ანა' });
    expect(updated.body).toMatchObject({ name: 'რედაქტირება', phone: '555', contactPerson: 'ანა' });
  });

  it('deletes a customer without invoices', async () => {
    const created = await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'წასაშლელი', taxId: '208000001' });
    expect((await call('DELETE', `/customers/${created.body.id}`)).status).toBe(204);
    expect((await call('GET', `/customers/${created.body.id}`)).status).toBe(404);
  });

  it('does not delete a customer with an invoice; archives instead', async () => {
    const created = await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'ინვოისიანი', taxId: '209000001' });
    await prisma.invoice.create({
      data: { companyId, number: 'TEST-1', date: new Date(), customerId: created.body.id, customerName: 'ინვოისიანი' },
    });

    const withCount = await call<CustomerDto>('GET', `/customers/${created.body.id}`);
    expect(withCount.body.invoiceCount).toBe(1);

    const refused = await call<{ error: string }>('DELETE', `/customers/${created.body.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('დააარქივო');

    const archived = await call<CustomerDto>('PATCH', `/customers/${created.body.id}`, { archived: true });
    expect(archived.body.archived).toBe(true);

    const active = await call<CustomerDto[]>('GET', `/companies/${companyId}/customers`);
    expect(active.body.some((c) => c.id === created.body.id)).toBe(false);
    const archivedList = await call<CustomerDto[]>('GET', `/companies/${companyId}/customers?archived=1`);
    expect(archivedList.body.map((c) => c.id)).toEqual([created.body.id]);

    const restored = await call<CustomerDto>('PATCH', `/customers/${created.body.id}`, { archived: false });
    expect(restored.body.archived).toBe(false);
  });

  it('warns about duplicates of archived customers too', async () => {
    const created = await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'დაარქივებული', taxId: '210000001' });
    await call('PATCH', `/customers/${created.body.id}`, { archived: true });
    const result = await call<DuplicateTaxIdBody>('POST', `/companies/${companyId}/customers`, { name: 'ახალი', taxId: '210000001' });
    expect(result.status).toBe(409);
    expect(result.body.duplicate.archived).toBe(true);
  });
});
