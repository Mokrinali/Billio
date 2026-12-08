import {
  AMOUNT_TOO_LARGE,
  AmountTooLargeError,
  MAX_STORED_VALUE,
  totalsTooLarge,
  calculateInvoice,
  calculateLine,
  displayStatus,
  toIsoDate,
  CURRENCIES,
  InvoiceMathError,
  isIsoDate,
  LANGUAGES,
  PRODUCT_LIMITS,
  VAT_MODES,
  DEFAULT_VAT_RATE_BP,
  type Currency,
  type DiscountType,
  type InvoiceDto,
  type InvoiceStatus,
  type Language,
  type VatMode,
} from '@billio/shared';
import { Prisma, type Invoice, type InvoiceItem } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { HttpError, idParam, notFound, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';
import { peekInvoiceNumber, reserveInvoiceNumber } from '../services/numbering.ts';

export const invoicesRouter = Router();

// ---------- Conversion ----------

export const isoDay = (date: Date) => date.toISOString().slice(0, 10);
/** "2026-12-10" -> stored as midnight UTC, so the calendar day never shifts with time zones. */
export const dayToDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Today's calendar day on this computer, for "overdue". */
export const todayIso = () => toIsoDate(new Date());

export type InvoiceWithItems = Invoice & {
  items: InvoiceItem[];
  payments: { amount: number }[];
  quote: { id: number; number: string; deletedAt: Date | null } | null;
  acts: { id: number; number: string }[];
};
/** Load an invoice with everything toInvoiceDto needs. */
export const invoiceInclude = {
  items: true,
  payments: { select: { amount: true } },
  quote: { select: { id: true, number: true, deletedAt: true } },
  acts: { where: { deletedAt: null }, select: { id: true, number: true }, orderBy: { id: "desc" as const }, take: 1 },
} as const;

/**
 * Whether a saved draft could be a finished invoice: a buyer, a total above 0, every line with a
 * quantity. The same rule wherever a draft leaves the draft state (status change, sending by mail).
 */
export function draftIsComplete(invoice: Pick<Invoice, 'customerId' | 'total'> & { items: Pick<InvoiceItem, 'quantity'>[] }): boolean {
  return Boolean(invoice.customerId) && invoice.total !== 0 && invoice.items.length > 0 && invoice.items.every((item) => item.quantity !== 0);
}

export function toInvoiceDto(invoice: InvoiceWithItems): InvoiceDto {
  const paid = invoice.payments.reduce((sum, payment) => sum + payment.amount, 0);
  const dueDate = invoice.dueDate ? isoDay(invoice.dueDate) : null;
  return {
    id: invoice.id,
    companyId: invoice.companyId,
    number: invoice.number,
    status: invoice.status as InvoiceStatus,
    date: isoDay(invoice.date),
    dueDate,
    customerId: invoice.customerId,
    customerName: invoice.customerName,
    customerTaxId: invoice.customerTaxId,
    customerAddress: invoice.customerAddress,
    bankAccountId: invoice.bankAccountId,
    bankName: invoice.bankName,
    bankCode: invoice.bankCode,
    iban: invoice.iban,
    currency: invoice.currency as Currency,
    vatMode: invoice.vatMode as VatMode,
    vatRateBp: invoice.vatRateBp,
    language: invoice.language as Language,
    discountType: invoice.discountType as DiscountType | null,
    discountValue: invoice.discountValue,
    paymentTerms: invoice.paymentTerms,
    deliveryTerms: invoice.deliveryTerms,
    note: invoice.note,
    subtotal: invoice.subtotal,
    discountTotal: invoice.discountTotal,
    netTotal: invoice.netTotal,
    vatTotal: invoice.vatTotal,
    total: invoice.total,
    items: [...invoice.items]
      .sort((a, b) => a.position - b.position)
      .map((item) => ({
        id: item.id,
        position: item.position,
        productId: item.productId,
        name: item.name,
        unit: item.unit,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountType: item.discountType as DiscountType | null,
        discountValue: item.discountValue,
        lineTotal: item.lineTotal,
      })),
    paid,
    displayStatus: displayStatus({ status: invoice.status as InvoiceStatus, dueDate, total: invoice.total, paid }, todayIso()),
    quote: invoice.quote && !invoice.quote.deletedAt ? { id: invoice.quote.id, number: invoice.quote.number } : null,
    act: invoice.acts[0] ? { id: invoice.acts[0].id, number: invoice.acts[0].number } : null,
    sentAt: invoice.sentAt ? invoice.sentAt.toISOString() : null,
    createdAt: invoice.createdAt.toISOString(),
    updatedAt: invoice.updatedAt.toISOString(),
  };
}

// ---------- Validation ----------

const isoDate = (message: string) => z.string().refine(isIsoDate, message);
const discountType = z.enum(['PERCENT', 'AMOUNT']).nullable();

const itemSchema = z
  .object({
    productId: z.number().int().positive().nullable(),
    name: z.string().trim().max(500, 'დასახელება ძალიან გრძელია'),
    unit: z.string().trim().max(PRODUCT_LIMITS.unitMaxLength, 'ერთეული ძალიან გრძელია'),
    quantity: z.number().int('არასწორი რაოდენობა').min(0, 'არასწორი რაოდენობა').max(MAX_STORED_VALUE, 'რაოდენობა ძალიან დიდია'),
    unitPrice: z.number().int('არასწორი ფასი').min(0, 'ფასი არ შეიძლება იყოს უარყოფითი').max(PRODUCT_LIMITS.maxPrice, 'ფასი ძალიან დიდია: მაქსიმუმ 21,474,836.47'),
    discountType,
    discountValue: z.number().int().min(0, 'ფასდაკლება არ შეიძლება იყოს უარყოფითი').max(MAX_STORED_VALUE, 'ფასდაკლება ძალიან დიდია'),
  })
  .strict();

export const invoiceSchema = z
  .object({
    status: z.enum(['DRAFT', 'SENT']),
    number: z.string().trim().min(1, 'ნომერი ცარიელია').max(50, 'ნომერი ძალიან გრძელია').nullable(),
    date: isoDate('თარიღი არასწორია'),
    dueDate: isoDate('გადახდის ვადა არასწორია').nullable(),
    customerId: z.number().int().positive().nullable(),
    bankAccountId: z.number().int().positive().nullable(),
    currency: z.enum(CURRENCIES, 'უცნობი ვალუტა'),
    vatMode: z.enum(VAT_MODES, 'უცნობი დღგ-ს რეჟიმი'),
    language: z.enum(LANGUAGES, 'უცნობი ენა'),
    discountType,
    discountValue: z.number().int().min(0, 'ფასდაკლება არ შეიძლება იყოს უარყოფითი').max(MAX_STORED_VALUE, 'ფასდაკლება ძალიან დიდია'),
    paymentTerms: z.string().trim().max(2000, 'მაქსიმუმ 2000 სიმბოლო'),
    deliveryTerms: z.string().trim().max(2000, 'მაქსიმუმ 2000 სიმბოლო'),
    note: z.string().trim().max(2000, 'მაქსიმუმ 2000 სიმბოლო'),
    items: z.array(itemSchema).max(500, 'მაქსიმუმ 500 პოზიცია'),
  })
  .strict();

export type InvoiceBody = z.infer<typeof invoiceSchema>;

/** Rules that only a finished (non-draft) invoice must meet, plus checks against the database. */
/** What `prepare` needs from the document being edited (an invoice, or the quote being converted). */
type ExistingDocument = Pick<Invoice, 'vatRateBp' | 'customerId' | 'bankAccountId' | 'bankName' | 'bankCode' | 'iban'>;

export async function prepare(companyId: number, body: InvoiceBody, existing?: ExistingDocument) {
  const final = body.status === 'SENT';

  if (body.dueDate && body.dueDate < body.date) {
    throw new HttpError(400, 'გადახდის ვადა ინვოისის თარიღზე ადრეა', 'dueDate');
  }
  if (final && body.customerId === null) throw new HttpError(400, 'აირჩიე მყიდველი', 'customerId');
  if (final && body.items.length === 0) throw new HttpError(400, 'დაამატე ერთი პოზიცია მაინც', 'items');
  body.items.forEach((item, index) => {
    if (item.name === '') throw new HttpError(400, 'პოზიციის დასახელება ცარიელია', `items.${index}.name`);
    if (final && item.quantity === 0) throw new HttpError(400, 'რაოდენობა უნდა იყოს 0-ზე მეტი', `items.${index}.quantity`);
  });

  // Customer: copy the details onto the invoice.
  let customer = { customerName: '', customerTaxId: '', customerAddress: '' };
  if (body.customerId !== null) {
    const found = await prisma.customer.findFirst({ where: { id: body.customerId, companyId } });
    if (!found) throw new HttpError(400, 'მყიდველი ვერ მოიძებნა', 'customerId');
    if (found.archivedAt && existing?.customerId !== found.id) {
      throw new HttpError(400, 'მყიდველი დაარქივებულია', 'customerId');
    }
    customer = { customerName: found.name, customerTaxId: found.taxId, customerAddress: found.address };
  }

  // Bank account: copy too.
  let bank = { bankName: '', bankCode: '', iban: '' };
  if (body.bankAccountId !== null) {
    const found = await prisma.bankAccount.findFirst({ where: { id: body.bankAccountId, companyId } });
    if (!found) throw new HttpError(400, 'საბანკო ანგარიში ვერ მოიძებნა', 'bankAccountId');
    bank = { bankName: found.bankName, bankCode: found.bankCode, iban: found.iban };
  } else if (existing && existing.bankAccountId === null && existing.iban) {
    // The account was deleted after this document was made: keep the details it was issued with.
    bank = { bankName: existing.bankName, bankCode: existing.bankCode, iban: existing.iban };
  }

  // Products must belong to this company.
  const productIds = [...new Set(body.items.map((item) => item.productId).filter((id): id is number => id !== null))];
  if (productIds.length > 0) {
    const count = await prisma.product.count({ where: { id: { in: productIds }, companyId } });
    if (count !== productIds.length) throw new HttpError(400, 'პროდუქტი ვერ მოიძებნა', 'items');
  }

  // Totals are always computed here, never taken from the browser.
  let totals;
  try {
    totals = calculateInvoice(
      body.items.map((item) => ({
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discount: { type: item.discountType, value: item.discountValue },
      })),
      body.vatMode,
      { type: body.discountType, value: body.discountValue },
      existing?.vatRateBp ?? DEFAULT_VAT_RATE_BP,
    );
  } catch (error) {
    if (!(error instanceof InvoiceMathError)) throw error;
    // Point at the faulty line, or at the invoice discount when every line is fine.
    const line = body.items.findIndex((item) => {
      try {
        calculateLine({ quantity: item.quantity, unitPrice: item.unitPrice, discount: { type: item.discountType, value: item.discountValue } });
        return false;
      } catch {
        return true;
      }
    });
    const lineField = error instanceof AmountTooLargeError ? 'price' : 'discount';
    throw new HttpError(400, error.message, line >= 0 ? `items.${line}.${lineField}` : 'discount');
  }
  // Each part fits, but the sum may not fit in the database column.
  if (totalsTooLarge(totals)) throw new HttpError(400, AMOUNT_TOO_LARGE, 'items');
  // A finished document of 0 could never be paid and would stay "overdue" forever.
  if (final && totals.total === 0) throw new HttpError(400, 'დოკუმენტის ჯამი 0-ია. შეამოწმე ფასები და ფასდაკლება.', 'items');

  const data = {
    date: dayToDate(body.date),
    dueDate: body.dueDate ? dayToDate(body.dueDate) : null,
    customerId: body.customerId,
    ...customer,
    bankAccountId: body.bankAccountId,
    ...bank,
    currency: body.currency,
    vatMode: body.vatMode,
    language: body.language,
    discountType: body.discountType,
    discountValue: body.discountType ? body.discountValue : 0,
    paymentTerms: body.paymentTerms,
    deliveryTerms: body.deliveryTerms,
    note: body.note,
    status: body.status,
    subtotal: totals.subtotal,
    discountTotal: totals.discount,
    netTotal: totals.net,
    vatTotal: totals.vat,
    total: totals.total,
  };
  const items = body.items.map((item, index) => ({
    position: index + 1,
    productId: item.productId,
    name: item.name,
    unit: item.unit,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    discountType: item.discountType,
    discountValue: item.discountType ? item.discountValue : 0,
    lineTotal: totals.lines[index]!.total,
  }));
  return { data, items };
}

/**
 * An act quotes the invoice's number, date, buyer and total in its stored text. Changing, reopening
 * or deleting the invoice under it would make the two disagree, so the act has to go first.
 */
export async function ensureNoLiveAct(invoiceId: number, action: string): Promise<void> {
  const act = await prisma.act.findFirst({ where: { invoiceId, deletedAt: null }, select: { number: true } });
  if (act) {
    throw new HttpError(409, `ამ ინვოისზე შექმნილია აქტი № ${act.number}. ინვოისის ${action} ჯერ აქტი წაშალე, შემდეგ კი თავიდან შექმენი.`);
  }
}

export function numberTaken(): HttpError {
  return new HttpError(409, 'ეს ნომერი უკვე გამოყენებულია. აირჩიე სხვა ან დატოვე ავტომატური.', 'number');
}

async function ensureNumberFree(companyId: number, number: string, exceptId?: number) {
  const taken = await prisma.invoice.findUnique({ where: { companyId_number: { companyId, number } }, select: { id: true } });
  if (taken && taken.id !== exceptId) throw numberTaken();
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

// ---------- Routes ----------

invoicesRouter.get('/companies/:id/invoices/next-number', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  res.json({ number: await prisma.$transaction((tx) => peekInvoiceNumber(tx, companyId)) });
});

invoicesRouter.post('/companies/:id/invoices', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const body = parse(invoiceSchema, req.body);
  const { data, items } = await prepare(companyId, body);

  try {
    const invoice = await prisma.$transaction(async (tx) => {
      // The number is reserved now, when saving, not when the form was opened.
      let number: string;
      if (body.number === null || body.number === (await peekInvoiceNumber(tx, companyId))) {
        number = await reserveInvoiceNumber(tx, companyId);
      } else {
        const taken = await tx.invoice.findUnique({ where: { companyId_number: { companyId, number: body.number } } });
        if (taken) throw numberTaken();
        number = body.number;
      }
      return tx.invoice.create({
        data: { ...data, companyId, number, items: { create: items } },
        include: invoiceInclude,
      });
    });
    res.status(201).json(toInvoiceDto(invoice));
  } catch (error) {
    if (isUniqueViolation(error)) throw numberTaken();
    throw error;
  }
});

invoicesRouter.get('/invoices/:id', async (req, res) => {
  const invoice = await prisma.invoice.findFirst({
    where: { id: idParam(req.params.id), deletedAt: null },
    include: invoiceInclude,
  });
  if (!invoice) throw notFound('ინვოისი');
  res.json(toInvoiceDto(invoice));
});

invoicesRouter.put('/invoices/:id', async (req, res) => {
  const existing = await prisma.invoice.findFirst({
    where: { id: idParam(req.params.id), deletedAt: null },
    include: { payments: { select: { amount: true } } },
  });
  if (!existing) throw notFound('ინვოისი');
  await ensureNoLiveAct(existing.id, 'შესაცვლელად');
  const body = parse(invoiceSchema, req.body);
  const { data, items } = await prepare(existing.companyId, body, existing);
  const number = body.number ?? existing.number;
  if (number !== existing.number) await ensureNumberFree(existing.companyId, number, existing.id);

  // Payments decide part of the status: an edit must not lose them or contradict them.
  const paid = existing.payments.reduce((sum, payment) => sum + payment.amount, 0);
  if (paid > 0 && body.status === 'DRAFT') {
    throw new HttpError(409, 'ინვოისს აქვს ჩანიშნული გადახდა, ამიტომ მონახაზად ვერ დაბრუნდება.');
  }
  if (paid > data.total) {
    throw new HttpError(409, 'ჩანიშნული გადახდები ახალ ჯამს აღემატება. ჯერ გადახდა შეასწორე.');
  }
  let status: string = body.status;
  if (existing.status === 'PAID' && body.status === 'SENT') {
    // Saving a paid invoice keeps it paid. Only a higher total that its payments no longer cover
    // reopens it; an invoice marked paid by hand with a partial payment stays paid on other edits.
    status = paid > 0 && paid < data.total && data.total > existing.total ? 'SENT' : 'PAID';
  }

  try {
    const invoice = await prisma.$transaction(async (tx) => {
      await tx.invoiceItem.deleteMany({ where: { invoiceId: existing.id } });
      return tx.invoice.update({
        where: { id: existing.id },
        data: { ...data, status, number, items: { create: items } },
        include: invoiceInclude,
      });
    });
    res.json(toInvoiceDto(invoice));
  } catch (error) {
    if (isUniqueViolation(error)) throw numberTaken();
    throw error;
  }
});
