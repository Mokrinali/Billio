// RS.ge documents (waybills, tax documents). The work is done in services/rs/documents.ts; these routes
// only validate input and pick the company. When RS wants the SMS code, the services throw 428 with
// RsPinRequiredBody fields; the error handler passes them through.
import { RS_DOC_TYPES, RS_KINDS, RS_TRANSPORT_MODES, type RsCreateInput, type RsSide } from '@billio/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { HttpError, idParam, notFound, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';
import { submitPin } from '../services/rs/eapi.ts';
import {
  activateDocument,
  buildDraft,
  cancelDocument,
  checkAccess,
  closeDocument,
  confirmDocument,
  createDocument,
  getRemoteDocument,
  listInvoiceDocuments,
  listRemote,
} from '../services/rs/documents.ts';

export const rsRouter = Router();

const kindSchema = z.enum(RS_KINDS, 'უცნობი დოკუმენტის სახე');
const sideSchema = z.enum(['issued', 'received'] satisfies RsSide[], 'უცნობი მხარე');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'თარიღი უნდა იყოს YYYY-MM-DD ფორმატში');
const text = (max: number) => z.string().trim().max(max, `მაქსიმუმ ${max} სიმბოლო`);

const createSchema = z
  .object({
    kind: kindSchema,
    type: z.union(RS_DOC_TYPES.map((type) => z.literal(type)), 'უცნობი ტიპი'),
    lines: z
      .array(
        z
          .object({
            invoiceItemId: z.number().int().positive(),
            quantity: z.number().int('რაოდენობა არასწორია').positive('რაოდენობა 0-ზე მეტი უნდა იყოს'),
            rsUnitId: z.number().int().positive('აირჩიე ერთეული'),
          })
          .strict(),
      )
      .min(1, 'აირჩიე ერთი სტრიქონი მაინც')
      .max(1000),
    startAddress: text(300),
    endAddress: text(300),
    transportMode: z.enum(RS_TRANSPORT_MODES, 'უცნობი ტრანსპორტირების სახე'),
    driverTin: text(20),
    driverName: text(200),
    driverForeign: z.boolean(),
    carNumber: text(20),
    transportText: text(300),
    transportCost: z.number().int().min(0, 'ტრანსპორტირების ხარჯი უარყოფითი ვერ იქნება'),
    transportCostPayer: z.union([z.literal(1), z.literal(2)]),
    rate: z.number().int().positive('კურსი 0-ზე მეტი უნდა იყოს'),
    comment: text(1000),
  })
  .strict() satisfies z.ZodType<RsCreateInput>;

const activateSchema = z
  .object({ beginDate: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'დრო უნდა იყოს YYYY-MM-DDTHH:MM ფორმატში').optional() })
  .strict();

/** The company of a (not deleted) invoice. */
async function invoiceCompanyId(value: unknown): Promise<number> {
  const invoice = await prisma.invoice.findFirst({ where: { id: idParam(value), deletedAt: null }, select: { companyId: true } });
  if (!invoice) throw notFound('ინვოისი');
  return invoice.companyId;
}

async function companyParam(value: unknown): Promise<number> {
  const id = idParam(value);
  await getCompanyOr404(id);
  return id;
}

function rsIdParam(value: unknown): number {
  try {
    return idParam(value);
  } catch {
    throw new HttpError(400, 'არასწორი RS დოკუმენტის ნომერი');
  }
}

// ---------- Access ----------

rsRouter.get('/companies/:id/rs/check', async (req, res) => {
  res.json(await checkAccess(await companyParam(req.params.id)));
});

rsRouter.post('/companies/:id/rs/pin', async (req, res) => {
  const company = await getCompanyOr404(idParam(req.params.id));
  const { pin } = parse(z.object({ pin: z.string().trim().regex(/^\d{4,8}$/, 'კოდი უნდა შედგებოდეს ციფრებისგან') }).strict(), req.body);
  await submitPin(company, pin);
  res.status(204).end();
});

// ---------- From an invoice ----------

rsRouter.get('/invoices/:id/rs-draft', async (req, res) => {
  const companyId = await invoiceCompanyId(req.params.id);
  const kind = parse(kindSchema, req.query.kind);
  res.json(await buildDraft(companyId, idParam(req.params.id), kind));
});

rsRouter.get('/invoices/:id/rs-documents', async (req, res) => {
  const companyId = await invoiceCompanyId(req.params.id);
  res.json(await listInvoiceDocuments(companyId, idParam(req.params.id)));
});

rsRouter.post('/invoices/:id/rs-documents', async (req, res) => {
  const companyId = await invoiceCompanyId(req.params.id);
  const input = parse(createSchema, req.body);
  res.status(201).json(await createDocument(companyId, idParam(req.params.id), input));
});

// ---------- One document on RS ----------

const documentPath = '/companies/:id/rs/documents/:kind/:rsId';

async function documentParams(params: Record<string, string>) {
  return {
    companyId: await companyParam(params.id),
    kind: parse(kindSchema, params.kind),
    rsId: rsIdParam(params.rsId),
  };
}

rsRouter.get(documentPath, async (req, res) => {
  const { companyId, kind, rsId } = await documentParams(req.params);
  res.json(await getRemoteDocument(companyId, kind, rsId));
});

rsRouter.post(`${documentPath}/activate`, async (req, res) => {
  const { companyId, kind, rsId } = await documentParams(req.params);
  const { beginDate } = parse(activateSchema, req.body ?? {});
  res.json(await activateDocument(companyId, kind, rsId, beginDate));
});

rsRouter.post(`${documentPath}/close`, async (req, res) => {
  const { companyId, kind, rsId } = await documentParams(req.params);
  res.json(await closeDocument(companyId, kind, rsId));
});

rsRouter.post(`${documentPath}/cancel`, async (req, res) => {
  const { companyId, kind, rsId } = await documentParams(req.params);
  res.json(await cancelDocument(companyId, kind, rsId));
});

rsRouter.post(`${documentPath}/confirm`, async (req, res) => {
  const { companyId, kind, rsId } = await documentParams(req.params);
  res.json(await confirmDocument(companyId, kind, rsId));
});

// ---------- Lists ----------

rsRouter.get('/companies/:id/rs/list', async (req, res) => {
  const companyId = await companyParam(req.params.id);
  const query = parse(z.object({ kind: kindSchema, side: sideSchema, from: dateSchema, to: dateSchema }), req.query);
  res.json(await listRemote(companyId, query.kind, query.side, query.from, query.to));
});
