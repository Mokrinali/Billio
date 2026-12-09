import {
  CURRENCIES,
  IMAGE_KINDS,
  INVOICE_TEMPLATES,
  LANGUAGES,
  MAX_IMAGE_BYTES,
  NUMBERING_LIMITS,
  normalizeTaxId,
  taxIdError,
  VAT_MODES,
  DOC_TYPES,
  effectiveNextNumber,
  YEAR_PLACEHOLDER,
  type DocType,
  type ImageKind,
  type NumberingDto,
} from '@billio/shared';
import { peekNumber, sequenceFor } from '../services/numbering.ts';
import { encryptSecret } from '../services/secret.ts';
import { forgetRsSession } from '../services/rs/eapi.ts';
import express, { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { HttpError, idParam, notFound, parse } from '../http.ts';
import { deleteCompanyImages, deleteImage, saveImage } from '../images.ts';
import {
  companyListSelect,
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
    // Empty is allowed while the company is being set up; otherwise the same rule as for customers.
    taxId: z
      .string()
      .transform(normalizeTaxId)
      .superRefine((value, ctx) => {
        const message = value === '' ? null : taxIdError(value);
        if (message) ctx.addIssue({ code: 'custom', message });
      }),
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
    qrEnabled: z.boolean(),
    actTextTemplate: z.string().trim().max(4000, 'მაქსიმუმ 4000 სიმბოლო'),
    defaultCurrency: z.enum(CURRENCIES, 'უცნობი ვალუტა'),
    defaultVatMode: z.enum(VAT_MODES, 'უცნობი დღგ-ს რეჟიმი'),
    defaultLanguage: z.enum(LANGUAGES, 'უცნობი ენა'),
    defaultPaymentTermId: z.number().int().positive().nullable(),
    smtpHost: z
      .string()
      .trim()
      .max(200, 'მაქსიმუმ 200 სიმბოლო')
      .regex(/^[A-Za-z0-9.-]*$/, 'სერვერის მისამართი: მხოლოდ ლათინური ასოები, ციფრები, წერტილი და ტირე (მაგ. smtp.gmail.com)'),
    smtpPort: z
      .number('პორტი უნდა იყოს რიცხვი')
      .int('პორტი უნდა იყოს მთელი რიცხვი')
      .min(1, 'პორტი 1-დან 65535-მდე')
      .max(65535, 'პორტი 1-დან 65535-მდე')
      .nullable(),
    smtpUser: text(200),
    smtpFromName: text(200),
    // Not trimmed: spaces can be part of a password.
    smtpPassword: z.string().max(500, 'მაქსიმუმ 500 სიმბოლო'),
    rsUser: text(100),
    rsPassword: z.string().max(200, 'მაქსიმუმ 200 სიმბოლო'),
    rsServiceUser: text(100),
    rsServicePassword: z.string().max(200, 'მაქსიმუმ 200 სიმბოლო'),
    rsStartAddress: text(300),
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
  const companies = await prisma.company.findMany({ orderBy: { id: 'asc' }, select: companyListSelect });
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

  const { smtpPassword, rsPassword, rsServicePassword, ...fields } = patch;
  const secret = (plain: string | undefined) => (plain === undefined ? undefined : plain === '' ? '' : encryptSecret(plain));
  const data = {
    ...fields,
    smtpPasswordEnc: secret(smtpPassword),
    rsPasswordEnc: secret(rsPassword),
    rsServicePasswordEnc: secret(rsServicePassword),
    // A different RS login is a different account: the remembered device (SMS) belongs to the old one.
    ...(fields.rsUser !== undefined || rsPassword !== undefined ? { rsDeviceCode: '' } : {}),
  };
  const company = await prisma.company.update({ where: { id }, data });
  if (fields.rsUser !== undefined || rsPassword !== undefined || fields.rsServiceUser !== undefined || rsServicePassword !== undefined) {
    forgetRsSession(id);
  }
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

// Numbering: invoices by default, ?doc=QUOTE or ?doc=ACT for the other documents

function docTypeOf(doc: unknown): DocType {
  return parse(z.enum(DOC_TYPES, 'უცნობი დოკუმენტი').default('INVOICE'), doc);
}

/** The settings plus the number the next document will really get (numbers typed by hand are skipped). */
async function numberingResponse(companyId: number, docType: DocType): Promise<NumberingDto> {
  return prisma.$transaction(async (tx) => {
    const sequence = await sequenceFor(tx, companyId, docType);
    return toNumberingDto(sequence, await peekNumber(tx, companyId, docType));
  });
}

companiesRouter.get('/companies/:id/numbering', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  res.json(await numberingResponse(companyId, docTypeOf(req.query.doc)));
});

companiesRouter.patch('/companies/:id/numbering', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const docType = docTypeOf(req.query.doc);
  const sequence = await prisma.$transaction((tx) => sequenceFor(tx, companyId, docType));
  const patch = parse(numberingPatchSchema, req.body);

  const result = { ...sequence, ...patch };
  if (result.yearlyReset && !result.prefix.includes(YEAR_PLACEHOLDER)) {
    throw new HttpError(
      400,
      `წლიური განულებისთვის პრეფიქსში ჩაწერე ${YEAR_PLACEHOLDER}, მაგ. INV-${YEAR_PLACEHOLDER}-. სხვაგვარად ახალი წლის ნომრები წინა წლისას დაემთხვევა.`,
      patch.yearlyReset !== undefined ? 'yearlyReset' : 'prefix',
    );
  }
  const year = new Date().getFullYear();
  // A reset that is due (a new year has begun) must not be lost because another setting changed.
  const resetDue = effectiveNextNumber(sequence, year) !== sequence.nextNumber && patch.nextNumber === undefined;
  await prisma.numberSequence.update({
    where: { id: sequence.id },
    // Any manual change counts as "set this year", so a yearly reset happens only when the year changes.
    data: { ...patch, ...(resetDue ? { nextNumber: 1 } : {}), lastResetYear: year },
  });
  res.json(await numberingResponse(companyId, docType));
});
