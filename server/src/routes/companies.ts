import {
  CURRENCIES,
  IMAGE_KINDS,
  INVOICE_TEMPLATES,
  LANGUAGES,
  MAX_IMAGE_BYTES,
  NUMBERING_LIMITS,
  TERM_KINDS,
  VAT_MODES,
  type ImageKind,
  type TermTemplateDto,
} from '@billio/shared';
import express, { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { HttpError, idParam, notFound, parse } from '../http.ts';
import { deleteCompanyImages, deleteImage, saveImage } from '../images.ts';
import {
  createCompany,
  getActiveCompanyId,
  getCompanyOr404,
  setActiveCompanyId,
  toCompanyDto,
  toCompanyListItem,
  toNumberingDto,
} from '../services/companies.ts';

export const companiesRouter = Router();

const text = (max: number) => z.string().trim().max(max, `მაქსიმუმ ${max} სიმბოლო`);

const nameSchema = z.string().trim().min(1, 'სახელი სავალდებულოა').max(200, 'მაქსიმუმ 200 სიმბოლო');

const companyPatchSchema = z
  .object({
    name: nameSchema,
    taxId: text(20),
    address: text(300),
    phone: text(50),
    website: text(200),
    email: z.union([z.literal(''), z.string().trim().max(200).pipe(z.email('არასწორი ელფოსტა'))]),
    autoInsertSignature: z.boolean(),
    invoiceTemplate: z.enum(INVOICE_TEMPLATES, 'უცნობი შაბლონი'),
    accentColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'ფერი უნდა იყოს #RRGGBB ფორმატში')
      .transform((value) => value.toUpperCase()),
    defaultCurrency: z.enum(CURRENCIES, 'უცნობი ვალუტა'),
    defaultVatMode: z.enum(VAT_MODES, 'უცნობი დღგ-ს რეჟიმი'),
    defaultLanguage: z.enum(LANGUAGES, 'უცნობი ენა'),
    defaultPaymentTermId: z.number().int().positive().nullable(),
  })
  .partial()
  .strict();

const numberingPatchSchema = z
  .object({
    prefix: text(NUMBERING_LIMITS.prefixMaxLength),
    nextNumber: z
      .number('შემდეგი ნომერი უნდა იყოს რიცხვი')
      .int('შემდეგი ნომერი უნდა იყოს მთელი რიცხვი')
      .min(1, 'შემდეგი ნომერი მინიმუმ 1')
      .max(NUMBERING_LIMITS.maxNumber, 'ნომერი ძალიან დიდია'),
    digits: z
      .number()
      .int()
      .min(NUMBERING_LIMITS.minDigits, `ციფრების რაოდენობა ${NUMBERING_LIMITS.minDigits}-დან`)
      .max(NUMBERING_LIMITS.maxDigits, `ციფრების რაოდენობა ${NUMBERING_LIMITS.maxDigits}-მდე`),
    yearlyReset: z.boolean(),
  })
  .partial()
  .strict();

// List and create

companiesRouter.get('/companies', async (_req, res) => {
  const companies = await prisma.company.findMany({ orderBy: { id: 'asc' }, select: { id: true, name: true } });
  res.json(companies.map(toCompanyListItem));
});

companiesRouter.post('/companies', async (req, res) => {
  const { name } = parse(z.object({ name: nameSchema }).strict(), req.body);
  const company = await createCompany(name);
  res.status(201).json(toCompanyDto(company));
});

// One company

companiesRouter.get('/companies/:id', async (req, res) => {
  res.json(toCompanyDto(await getCompanyOr404(idParam(req.params.id))));
});

companiesRouter.patch('/companies/:id', async (req, res) => {
  const id = idParam(req.params.id);
  await getCompanyOr404(id);
  const patch = parse(companyPatchSchema, req.body);

  if (patch.defaultPaymentTermId != null) {
    const term = await prisma.termTemplate.findFirst({
      where: { id: patch.defaultPaymentTermId, companyId: id, kind: 'PAYMENT' },
    });
    if (!term) throw new HttpError(400, 'გადახდის პირობა ვერ მოიძებნა', 'defaultPaymentTermId');
  }

  const company = await prisma.company.update({ where: { id }, data: patch });
  res.json(toCompanyDto(company));
});

companiesRouter.delete('/companies/:id', async (req, res) => {
  const id = idParam(req.params.id);
  await getCompanyOr404(id);

  const [invoices, quotes] = await Promise.all([
    prisma.invoice.count({ where: { companyId: id } }),
    prisma.quote.count({ where: { companyId: id } }),
  ]);
  if (invoices + quotes > 0) {
    throw new HttpError(409, 'კომპანიას აქვს ინვოისები ან წინადადებები, ამიტომ ვერ წაიშლება');
  }

  const activeBefore = await getActiveCompanyId();
  await prisma.company.delete({ where: { id } });
  await deleteCompanyImages(id);
  if (activeBefore === id) {
    await setActiveCompanyId(await getActiveCompanyId());
  }
  res.status(204).end();
});

// Images: logo, signature, stamp

const IMAGE_FIELD: Record<ImageKind, 'logoPath' | 'signaturePath' | 'stampPath'> = {
  logo: 'logoPath',
  signature: 'signaturePath',
  stamp: 'stampPath',
};

function imageKind(value: unknown): ImageKind {
  if (typeof value === 'string' && (IMAGE_KINDS as readonly string[]).includes(value)) return value as ImageKind;
  throw notFound('სურათის ტიპი');
}

companiesRouter.put(
  '/companies/:id/images/:kind',
  express.raw({ type: () => true, limit: MAX_IMAGE_BYTES }),
  async (req, res) => {
    const id = idParam(req.params.id);
    const kind = imageKind(req.params.kind);
    const company = await getCompanyOr404(id);
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (data.length === 0) throw new HttpError(400, 'ფაილი ცარიელია');

    const field = IMAGE_FIELD[kind];
    const relative = await saveImage(id, kind, data);
    const updated = await prisma.company.update({ where: { id }, data: { [field]: relative } });
    await deleteImage(company[field]);
    res.json(toCompanyDto(updated));
  },
);

companiesRouter.delete('/companies/:id/images/:kind', async (req, res) => {
  const id = idParam(req.params.id);
  const kind = imageKind(req.params.kind);
  const company = await getCompanyOr404(id);
  const field = IMAGE_FIELD[kind];
  const updated = await prisma.company.update({ where: { id }, data: { [field]: null } });
  await deleteImage(company[field]);
  res.json(toCompanyDto(updated));
});

// Invoice numbering

async function invoiceSequence(companyId: number) {
  await getCompanyOr404(companyId);
  return prisma.numberSequence.upsert({
    where: { companyId_docType: { companyId, docType: 'INVOICE' } },
    create: { companyId, docType: 'INVOICE', prefix: 'INV-', digits: 4, lastResetYear: new Date().getFullYear() },
    update: {},
  });
}

companiesRouter.get('/companies/:id/numbering', async (req, res) => {
  res.json(toNumberingDto(await invoiceSequence(idParam(req.params.id))));
});

companiesRouter.patch('/companies/:id/numbering', async (req, res) => {
  const sequence = await invoiceSequence(idParam(req.params.id));
  const patch = parse(numberingPatchSchema, req.body);
  const updated = await prisma.numberSequence.update({
    where: { id: sequence.id },
    // Any manual change counts as "set this year", so a yearly reset happens only when the year changes.
    data: { ...patch, lastResetYear: new Date().getFullYear() },
  });
  res.json(toNumberingDto(updated));
});

// Term templates (read-only here; managed in block 5)

companiesRouter.get('/companies/:id/term-templates', async (req, res) => {
  const id = idParam(req.params.id);
  await getCompanyOr404(id);
  const kind = parse(z.enum(TERM_KINDS).optional(), req.query.kind);
  const terms = await prisma.termTemplate.findMany({
    where: { companyId: id, ...(kind ? { kind } : {}) },
    orderBy: { id: 'asc' },
  });
  res.json(
    terms.map((term): TermTemplateDto => ({ id: term.id, kind: term.kind as TermTemplateDto['kind'], title: term.title, text: term.text })),
  );
});
