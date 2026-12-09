import {
  CURRENCIES,
  IMPORT_FIELD_LABEL,
  IMPORT_FIELDS,
  PRODUCT_LIMITS,
  PRODUCT_UNITS,
  RS_UNITS,
  VAT_MODE_LABEL,
  VAT_MODES,
  parseProductRow,
  type Currency,
  type ImportResultRow,
  type ProductDto,
  type ProductImportResult,
  type ProductInput,
  type VatMode,
} from '@billio/shared';
import type { Product } from '@prisma/client';
import ExcelJS from 'exceljs';
import express, { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { attachmentName, buildSheet, readFirstSheet, toBuffer, XLSX_MIME } from '../excel.ts';
import { HttpError, idParam, notFound, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';

export const productsRouter = Router();

type ProductWithUsage = Product & { _count: { invoiceItems: number; quoteItems: number } };
const withUsage = { _count: { select: { invoiceItems: true, quoteItems: true } } } as const;

function toDto(product: ProductWithUsage): ProductDto {
  return {
    id: product.id,
    companyId: product.companyId,
    name: product.name,
    unit: product.unit,
    price: product.price,
    currency: product.currency as Currency,
    vatMode: product.vatMode as VatMode,
    note: product.note,
    rsUnitId: product.rsUnitId,
    archived: product.archivedAt !== null,
    usageCount: product._count.invoiceItems + product._count.quoteItems,
  };
}

const fields = {
  name: z
    .string()
    .trim()
    .min(1, 'დასახელება სავალდებულოა')
    .max(PRODUCT_LIMITS.nameMaxLength, `მაქსიმუმ ${PRODUCT_LIMITS.nameMaxLength} სიმბოლო`),
  unit: z.string().trim().max(PRODUCT_LIMITS.unitMaxLength, `მაქსიმუმ ${PRODUCT_LIMITS.unitMaxLength} სიმბოლო`),
  price: z
    .number('ფასი უნდა იყოს რიცხვი')
    .int('ფასი არასწორია')
    .min(0, 'ფასი არ შეიძლება იყოს უარყოფითი')
    .max(PRODUCT_LIMITS.maxPrice, 'ფასი ძალიან დიდია: მაქსიმუმ 21,474,836.47'),
  currency: z.enum(CURRENCIES, 'უცნობი ვალუტა'),
  vatMode: z.enum(VAT_MODES, 'უცნობი დღგ-ს რეჟიმი'),
  note: z.string().trim().max(PRODUCT_LIMITS.noteMaxLength, `მაქსიმუმ ${PRODUCT_LIMITS.noteMaxLength} სიმბოლო`),
};

/** An RS unit id from RS_UNITS, or null (guess from the unit text). */
function rsUnitIdSchema() {
  return z
    .number()
    .int()
    .refine((id) => RS_UNITS.some((unit) => unit.id === id), 'უცნობი ერთეული')
    .nullable();
}

const createSchema = z
  .object({ ...fields, unit: fields.unit.default(''), note: fields.note.default(''), rsUnitId: rsUnitIdSchema().optional() })
  .strict();

const patchSchema = z
  .object({ ...fields, rsUnitId: rsUnitIdSchema(), archived: z.boolean() })
  .partial()
  .strict();

const cell = z.union([z.string(), z.number(), z.null()]);
const importSchema = z
  .object({
    rows: z
      .array(
        z.object({
          row: z.number().int().positive(),
          raw: z.object(Object.fromEntries(IMPORT_FIELDS.map((field) => [field, cell.optional()]))).strict(),
        }),
      )
      .max(PRODUCT_LIMITS.maxImportRows, `ერთ ჯერზე მაქსიმუმ ${PRODUCT_LIMITS.maxImportRows} სტრიქონი`),
    dryRun: z.boolean(),
  })
  .strict();

async function productOr404(id: number): Promise<ProductWithUsage> {
  const product = await prisma.product.findUnique({ where: { id }, include: withUsage });
  if (!product) throw notFound('პროდუქტი');
  return product;
}

/** Names are matched ignoring case and repeated spaces, so "Cement  M400" equals "cement m400". */
const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ka');

function sameValues(product: Product, input: ProductInput): boolean {
  return (
    product.name === input.name &&
    product.unit === input.unit &&
    product.price === input.price &&
    product.currency === input.currency &&
    product.vatMode === input.vatMode &&
    product.note === input.note
  );
}

// List, create, edit, delete

productsRouter.get('/companies/:id/products', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const { q, archived } = parse(z.object({ q: z.string().optional(), archived: z.enum(['0', '1']).optional() }), req.query);
  const products = await prisma.product.findMany({
    where: { companyId, archivedAt: archived === '1' ? { not: null } : null },
    include: withUsage,
    orderBy: { name: 'asc' },
  });
  const needle = (q ?? '').trim().toLocaleLowerCase('ka');
  const found = needle ? products.filter((p) => p.name.toLocaleLowerCase('ka').includes(needle)) : products;
  res.json(found.map(toDto));
});

productsRouter.post('/companies/:id/products', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const data = parse(createSchema, req.body);
  const product = await prisma.product.create({ data: { ...data, companyId }, include: withUsage });
  res.status(201).json(toDto(product));
});

productsRouter.get('/products/:id', async (req, res) => {
  res.json(toDto(await productOr404(idParam(req.params.id))));
});

productsRouter.patch('/products/:id', async (req, res) => {
  const product = await productOr404(idParam(req.params.id));
  const { archived, ...data } = parse(patchSchema, req.body);
  const updated = await prisma.product.update({
    where: { id: product.id },
    data: {
      ...data,
      ...(archived === undefined ? {} : { archivedAt: archived ? (product.archivedAt ?? new Date()) : null }),
    },
    include: withUsage,
  });
  res.json(toDto(updated));
});

productsRouter.delete('/products/:id', async (req, res) => {
  const product = await productOr404(idParam(req.params.id));
  if (product._count.invoiceItems + product._count.quoteItems > 0) {
    throw new HttpError(409, 'პროდუქტი გამოყენებულია ინვოისში, ამიტომ ვერ წაიშლება. შეგიძლია დააარქივო.');
  }
  await prisma.product.delete({ where: { id: product.id } });
  res.status(204).end();
});

// Excel export, template and import

const EXPORT_COLUMNS = [
  { header: IMPORT_FIELD_LABEL.name, width: 40 },
  { header: IMPORT_FIELD_LABEL.unit, width: 12 },
  { header: IMPORT_FIELD_LABEL.price, width: 14, numFmt: '0.00' },
  { header: IMPORT_FIELD_LABEL.currency, width: 10 },
  { header: IMPORT_FIELD_LABEL.vatMode, width: 24 },
  { header: IMPORT_FIELD_LABEL.note, width: 40 },
];

productsRouter.get('/companies/:id/products/export.xlsx', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const products = await prisma.product.findMany({ where: { companyId, archivedAt: null }, orderBy: { name: 'asc' } });

  const workbook = new ExcelJS.Workbook();
  buildSheet(
    workbook,
    'პროდუქტები',
    EXPORT_COLUMNS,
    products.map((p) => [p.name, p.unit || null, p.price / 100, p.currency, VAT_MODE_LABEL[p.vatMode as VatMode], p.note || null]),
  );
  res.setHeader('Content-Type', XLSX_MIME);
  res.setHeader('Content-Disposition', attachmentName('products'));
  res.send(await toBuffer(workbook));
});

productsRouter.get('/product-template.xlsx', async (_req, res) => {
  const workbook = new ExcelJS.Workbook();
  const sheet = buildSheet(workbook, 'პროდუქტები', EXPORT_COLUMNS, []);

  // Dropdowns help, but other values stay allowed (e.g. a unit not in the list).
  const list = (values: readonly string[]) => ({
    type: 'list' as const,
    allowBlank: true,
    showErrorMessage: false,
    formulae: [`"${values.join(',')}"`],
  });
  for (let row = 2; row <= 1001; row++) {
    sheet.getCell(`B${row}`).dataValidation = list(PRODUCT_UNITS);
    sheet.getCell(`D${row}`).dataValidation = list(CURRENCIES);
    sheet.getCell(`E${row}`).dataValidation = list(VAT_MODES.map((mode) => VAT_MODE_LABEL[mode]));
  }

  const help = workbook.addWorksheet('ინსტრუქცია');
  help.columns = [{ width: 18 }, { width: 70 }];
  const lines: [string, string][] = [
    ['როგორ შევავსო', 'პროდუქტები ჩაწერე პირველ ფურცელზე, ერთი პროდუქტი ერთ სტრიქონში. სათაურების სტრიქონი არ შეცვალო.'],
    ['', ''],
    [IMPORT_FIELD_LABEL.name, 'სავალდებულო. მაგ.: კონსულტაცია'],
    [IMPORT_FIELD_LABEL.unit, `არასავალდებულო. მაგ.: ${PRODUCT_UNITS.join(', ')} ან სხვა`],
    [IMPORT_FIELD_LABEL.price, 'სავალდებულო. მაგ.: 150 ან 150.50'],
    [IMPORT_FIELD_LABEL.currency, 'GEL, USD ან EUR. ცარიელზე აიღება კომპანიის ნაგულისხმევი ვალუტა.'],
    [IMPORT_FIELD_LABEL.vatMode, `${VAT_MODES.map((mode) => VAT_MODE_LABEL[mode]).join(' / ')}. ცარიელზე აიღება ნაგულისხმევი.`],
    [IMPORT_FIELD_LABEL.note, 'არასავალდებულო'],
    ['', ''],
    ['განმეორება', 'თუ ასეთი დასახელებით პროდუქტი უკვე არის, ის განახლდება და ახალი არ დაემატება.'],
  ];
  for (const line of lines) help.addRow(line);
  help.getColumn(1).font = { bold: true };

  res.setHeader('Content-Type', XLSX_MIME);
  res.setHeader('Content-Disposition', attachmentName('products-template'));
  res.send(await toBuffer(workbook));
});

productsRouter.post(
  '/companies/:id/products/import/read',
  express.raw({ type: () => true, limit: '5mb' }),
  async (req, res) => {
    await getCompanyOr404(idParam(req.params.id));
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (data.length === 0) throw new HttpError(400, 'ფაილი ცარიელია');
    res.json(await readFirstSheet(data, PRODUCT_LIMITS.maxImportRows));
  },
);

productsRouter.post('/companies/:id/products/import', async (req, res) => {
  const companyId = idParam(req.params.id);
  const company = await getCompanyOr404(companyId);
  const { rows, dryRun } = parse(importSchema, req.body);
  const defaults = { currency: company.defaultCurrency as Currency, vatMode: company.defaultVatMode as VatMode };

  const existing = await prisma.product.findMany({ where: { companyId, archivedAt: null } });
  const byName = new Map(existing.map((product) => [nameKey(product.name), product]));
  const seenInFile = new Map<string, number>();

  const result: ImportResultRow[] = rows.map(({ row, raw }) => {
    const parsed = parseProductRow(raw, defaults);
    if (!parsed.ok) return { row, status: 'error', errors: parsed.errors };
    const key = nameKey(parsed.value.name);
    const firstRow = seenInFile.get(key);
    if (firstRow !== undefined) {
      return { row, status: 'error', errors: [`იგივე დასახელება უკვე არის ${firstRow}-ე სტრიქონში`] };
    }
    seenInFile.set(key, row);
    const match = byName.get(key);
    if (!match) return { row, status: 'create', value: parsed.value };
    return {
      row,
      status: sameValues(match, parsed.value) ? 'unchanged' : 'update',
      value: parsed.value,
      productId: match.id,
    };
  });

  if (!dryRun) {
    await prisma.$transaction(async (tx) => {
      for (const item of result) {
        if (item.status === 'create') await tx.product.create({ data: { ...item.value!, companyId } });
        if (item.status === 'update') await tx.product.update({ where: { id: item.productId! }, data: item.value! });
      }
    });
  }

  const count = (status: ImportResultRow['status']) => result.filter((item) => item.status === status).length;
  const body: ProductImportResult = {
    rows: result,
    created: count('create'),
    updated: count('update'),
    unchanged: count('unchanged'),
    failed: count('error'),
    saved: !dryRun,
  };
  res.json(body);
});
