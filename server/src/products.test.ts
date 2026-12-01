import type { CompanyDto, ProductDto, ProductImportResult, SheetDto } from '@billio/shared';
import ExcelJS from 'exceljs';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from './db.ts';
import { useTestApi } from './test/helpers.ts';

const { call, state } = useTestApi();

let companyId: number;

beforeAll(async () => {
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'პროდუქტების კომპანია' })).body.id;
});

async function xlsx(rows: (string | number | null)[][], sheetName = 'Sheet1'): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  for (const row of rows) sheet.addRow(row);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

async function download(url: string): Promise<{ status: number; type: string | null; disposition: string | null; data: Uint8Array }> {
  const response = await fetch(state.base + url);
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    disposition: response.headers.get('content-disposition'),
    data: new Uint8Array(await response.arrayBuffer()),
  };
}

/** Reads a file through the API and maps columns by position, like the import dialog does. */
async function importFile(data: Uint8Array, dryRun: boolean, mapping = { name: 0, unit: 1, price: 2, currency: 3, vatMode: 4, note: 5 }) {
  const sheet = await call<SheetDto>('POST', `/companies/${companyId}/products/import/read`, data);
  expect(sheet.status).toBe(200);
  const rows = sheet.body.rows.map(({ row, cells }) => ({
    row,
    raw: Object.fromEntries(Object.entries(mapping).map(([field, index]) => [field, cells[index] ?? null])),
  }));
  return call<ProductImportResult>('POST', `/companies/${companyId}/products/import`, { rows, dryRun });
}

describe('products CRUD', () => {
  it('creates, edits and lists products', async () => {
    const created = await call<ProductDto>('POST', `/companies/${companyId}/products`, {
      name: 'კონსულტაცია',
      unit: 'საათი',
      price: 15000,
      currency: 'GEL',
      vatMode: 'INCLUDED',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'კონსულტაცია', unit: 'საათი', price: 15000, note: '', archived: false, usageCount: 0 });

    const updated = await call<ProductDto>('PATCH', `/products/${created.body.id}`, { price: 17550, note: 'ონლაინ' });
    expect(updated.body).toMatchObject({ price: 17550, note: 'ონლაინ' });

    const found = await call<ProductDto[]>('GET', `/companies/${companyId}/products?q=${encodeURIComponent('კონსულ')}`);
    expect(found.body.map((p) => p.name)).toEqual(['კონსულტაცია']);
  });

  it.each([
    [{ name: '', price: 100, currency: 'GEL', vatMode: 'NONE' }, 'name'],
    [{ name: 'X', price: -1, currency: 'GEL', vatMode: 'NONE' }, 'price'],
    [{ name: 'X', price: 1.5, currency: 'GEL', vatMode: 'NONE' }, 'price'],
    [{ name: 'X', price: 100, currency: 'GBP', vatMode: 'NONE' }, 'currency'],
    [{ name: 'X', price: 100, currency: 'GEL', vatMode: 'MAYBE' }, 'vatMode'],
  ])('rejects %j', async (body, field) => {
    const result = await call<{ field: string }>('POST', `/companies/${companyId}/products`, body);
    expect(result.status).toBe(400);
    expect(result.body.field).toBe(field);
  });

  it('deletes an unused product but only archives a used one', async () => {
    const unused = await call<ProductDto>('POST', `/companies/${companyId}/products`, {
      name: 'წასაშლელი',
      price: 100,
      currency: 'GEL',
      vatMode: 'NONE',
    });
    expect((await call('DELETE', `/products/${unused.body.id}`)).status).toBe(204);

    const used = await call<ProductDto>('POST', `/companies/${companyId}/products`, {
      name: 'გამოყენებული',
      price: 100,
      currency: 'GEL',
      vatMode: 'NONE',
    });
    const invoice = await prisma.invoice.create({ data: { companyId, number: 'P-1', date: new Date() } });
    await prisma.invoiceItem.create({ data: { invoiceId: invoice.id, position: 1, productId: used.body.id, name: 'გამოყენებული' } });

    expect((await call<ProductDto>('GET', `/products/${used.body.id}`)).body.usageCount).toBe(1);
    const refused = await call<{ error: string }>('DELETE', `/products/${used.body.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('დააარქივო');

    await call('PATCH', `/products/${used.body.id}`, { archived: true });
    const active = await call<ProductDto[]>('GET', `/companies/${companyId}/products`);
    expect(active.body.some((p) => p.id === used.body.id)).toBe(false);
    const archived = await call<ProductDto[]>('GET', `/companies/${companyId}/products?archived=1`);
    expect(archived.body.map((p) => p.id)).toEqual([used.body.id]);
  });
});

describe('Excel import', () => {
  it('imports a 50-row file', async () => {
    const units = ['ცალი', 'კგ', 'მ', 'მ²', 'მ³', 'ლ', 'საათი', 'სერვისი'];
    const rows: (string | number | null)[][] = [['დასახელება', 'ერთეული', 'ფასი', 'ვალუტა', 'დღგ', 'შენიშვნა']];
    for (let i = 1; i <= 50; i++) {
      rows.push([
        `სამშენებლო მასალა ${i}`,
        units[i % units.length]!,
        i % 3 === 0 ? `${i},50` : i * 10.25,
        i % 5 === 0 ? 'USD' : null,
        i % 4 === 0 ? 'ემატება' : null,
        i % 7 === 0 ? `შენიშვნა ${i}` : null,
      ]);
    }
    const file = await xlsx(rows);

    const preview = await importFile(file, true);
    expect(preview.body).toMatchObject({ created: 50, updated: 0, unchanged: 0, failed: 0, saved: false });
    const before = await call<ProductDto[]>('GET', `/companies/${companyId}/products?q=${encodeURIComponent('სამშენებლო')}`);
    expect(before.body).toHaveLength(0);

    const saved = await importFile(file, false);
    expect(saved.body).toMatchObject({ created: 50, failed: 0, saved: true });

    const list = await call<ProductDto[]>('GET', `/companies/${companyId}/products?q=${encodeURIComponent('სამშენებლო')}`);
    expect(list.body).toHaveLength(50);
    const third = list.body.find((p) => p.name === 'სამშენებლო მასალა 3')!;
    expect(third).toMatchObject({ unit: 'მ²', price: 350, currency: 'GEL', vatMode: 'INCLUDED' });
    const twenty = list.body.find((p) => p.name === 'სამშენებლო მასალა 20')!;
    expect(twenty).toMatchObject({ price: 20500, currency: 'USD', vatMode: 'ADDED' });
    const seven = list.body.find((p) => p.name === 'სამშენებლო მასალა 7')!;
    expect(seven.note).toBe('შენიშვნა 7');
  });

  it('exported file imports back unchanged', async () => {
    const before = await call<ProductDto[]>('GET', `/companies/${companyId}/products`);

    const exported = await download(`/companies/${companyId}/products/export.xlsx`);
    expect(exported.status).toBe(200);
    expect(exported.type).toContain('spreadsheetml');
    expect(exported.disposition).toMatch(/attachment; filename="Billio-products-\d{4}-\d{2}-\d{2}\.xlsx"/);

    const sheet = await call<SheetDto>('POST', `/companies/${companyId}/products/import/read`, exported.data);
    expect(sheet.body.headers).toEqual(['დასახელება', 'ერთეული', 'ფასი', 'ვალუტა', 'დღგ', 'შენიშვნა']);
    expect(sheet.body.rows).toHaveLength(before.body.length);

    const result = await importFile(exported.data, false);
    expect(result.body).toMatchObject({ created: 0, updated: 0, failed: 0, unchanged: before.body.length });

    const after = await call<ProductDto[]>('GET', `/companies/${companyId}/products`);
    const strip = (list: ProductDto[]) => list.map(({ name, unit, price, currency, vatMode, note }) => ({ name, unit, price, currency, vatMode, note }));
    expect(strip(after.body)).toEqual(strip(before.body));
  });

  it('updates existing products by name (ignoring case and spaces) and adds new ones', async () => {
    const file = await xlsx([
      ['Name', 'Price'],
      ['სამშენებლო   მასალა 1', 999],
      ['ახალი პროდუქტი', 5],
    ]);
    const result = await importFile(file, false, { name: 0, price: 1 } as never);
    expect(result.body).toMatchObject({ created: 1, updated: 1, failed: 0 });
    const updated = await call<ProductDto[]>('GET', `/companies/${companyId}/products?q=${encodeURIComponent('მასალა 1')}`);
    const product = updated.body.find((p) => p.name === 'სამშენებლო მასალა 1');
    expect(product?.price).toBe(99900);
    expect(updated.body.filter((p) => p.name.includes('  '))).toEqual([]);
  });

  it('shows broken rows with their Excel row number and saves only the good ones', async () => {
    const file = await xlsx([
      ['დასახელება', 'ერთეული', 'ფასი', 'ვალუტა', 'დღგ'],
      ['კარგი 1', 'ცალი', 10, 'GEL', null],
      [null, 'ცალი', 10, null, null],
      ['ცუდი ფასი', 'ცალი', 'ძვირი', null, null],
      ['ცუდი ვალუტა', 'ცალი', 10, 'GBP', null],
      ['კარგი 1', 'ცალი', 11, null, null],
      [null, null, null, null, null],
      ['კარგი 2', 'კგ', '1 200,50', '€', 'არა'],
    ]);
    const preview = await importFile(file, true);
    expect(preview.body).toMatchObject({ created: 2, failed: 4 });
    const errors = preview.body.rows.filter((r) => r.status === 'error');
    expect(errors.map((r) => r.row)).toEqual([3, 4, 5, 6]);
    expect(errors[0]!.errors).toEqual(['დასახელება ცარიელია']);
    expect(errors[1]!.errors![0]).toContain('ძვირი');
    expect(errors[2]!.errors![0]).toContain('GBP');
    expect(errors[3]!.errors![0]).toContain('2-ე სტრიქონში');

    const saved = await importFile(file, false);
    expect(saved.body).toMatchObject({ created: 2, failed: 4, saved: true });
    const good = await call<ProductDto[]>('GET', `/companies/${companyId}/products?q=${encodeURIComponent('კარგი 2')}`);
    expect(good.body[0]).toMatchObject({ unit: 'კგ', price: 120050, currency: 'EUR', vatMode: 'NONE' });
  });

  it('refuses files that are not xlsx', async () => {
    const result = await call<{ error: string }>(
      'POST',
      `/companies/${companyId}/products/import/read`,
      new TextEncoder().encode('name,price\nX,1'),
    );
    expect(result.status).toBe(400);
    expect(result.body.error).toContain('.xlsx');
  });

  it('reads formulas, rich text and the first sheet with data', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('ცარიელი');
    const sheet = workbook.addWorksheet('მონაცემები');
    sheet.addRow(['დასახელება', 'ფასი']);
    sheet.addRow([{ richText: [{ text: 'მდიდარი ' }, { text: 'ტექსტი' }] }, { formula: '2*5', result: 10 }]);
    const data = new Uint8Array(await workbook.xlsx.writeBuffer());
    const read = await call<SheetDto>('POST', `/companies/${companyId}/products/import/read`, data);
    expect(read.body.headers).toEqual(['დასახელება', 'ფასი']);
    expect(read.body.rows).toEqual([{ row: 2, cells: ['მდიდარი ტექსტი', 10] }]);
  });

  it('serves a template with headers and instructions', async () => {
    const template = await download('/product-template.xlsx');
    expect(template.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(template.data.buffer as ArrayBuffer);
    expect(workbook.worksheets.map((ws) => ws.name)).toEqual(['პროდუქტები', 'ინსტრუქცია']);
    expect(workbook.worksheets[0]!.getRow(1).values).toEqual([undefined, 'დასახელება', 'ერთეული', 'ფასი', 'ვალუტა', 'დღგ', 'შენიშვნა']);
    expect(workbook.worksheets[0]!.getCell('B2').dataValidation?.type).toBe('list');
  });
});
