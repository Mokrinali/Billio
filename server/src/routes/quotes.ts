// Commercial offers (quotes): same content as an invoice, own numbering, "valid until",
// and one-click conversion into an invoice.
import { isIsoDate, type Currency, type DiscountType, type Language, type QuoteDto, type QuoteListItem, type VatMode } from '@billio/shared';
import { Prisma, type Quote, type QuoteItem } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { HttpError, idParam, notFound, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';
import { numberForNew, peekNumber } from '../services/numbering.ts';
import { dayToDate, invoiceInclude, invoiceSchema, isoDay, prepare, todayIso, toInvoiceDto, type InvoiceBody } from './invoices.ts';

export const quotesRouter = Router();

type QuoteWithItems = Quote & {
  items: QuoteItem[];
  invoices: { id: number; number: string }[];
};

export const quoteInclude = {
  items: true,
  invoices: { where: { deletedAt: null }, select: { id: true, number: true }, orderBy: { id: 'desc' as const }, take: 1 },
} as const;

export function toQuoteDto(quote: QuoteWithItems): QuoteDto {
  const validUntil = quote.validUntil ? isoDay(quote.validUntil) : null;
  return {
    id: quote.id,
    companyId: quote.companyId,
    number: quote.number,
    date: isoDay(quote.date),
    validUntil,
    expired: validUntil !== null && validUntil < todayIso(),
    customerId: quote.customerId,
    customerName: quote.customerName,
    customerTaxId: quote.customerTaxId,
    customerAddress: quote.customerAddress,
    bankAccountId: quote.bankAccountId,
    bankName: quote.bankName,
    bankCode: quote.bankCode,
    iban: quote.iban,
    currency: quote.currency as Currency,
    vatMode: quote.vatMode as VatMode,
    vatRateBp: quote.vatRateBp,
    language: quote.language as Language,
    discountType: quote.discountType as DiscountType | null,
    discountValue: quote.discountValue,
    paymentTerms: quote.paymentTerms,
    deliveryTerms: quote.deliveryTerms,
    note: quote.note,
    subtotal: quote.subtotal,
    discountTotal: quote.discountTotal,
    netTotal: quote.netTotal,
    vatTotal: quote.vatTotal,
    total: quote.total,
    items: [...quote.items]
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
    invoice: quote.invoices[0] ?? null,
    createdAt: quote.createdAt.toISOString(),
    updatedAt: quote.updatedAt.toISOString(),
  };
}

const quoteSchema = invoiceSchema
  .omit({ status: true, dueDate: true })
  .extend({ validUntil: z.string().refine(isIsoDate, '„ძალაშია -მდე“ თარიღი არასწორია').nullable() })
  .strict();

const quoteTaken = () => new HttpError(409, 'ეს ნომერი უკვე გამოყენებულია. აირჩიე სხვა ან დატოვე ავტომატური.', 'number');

/** A quote is always a finished document, checked with the same rules as an invoice. */
async function prepareQuote(companyId: number, body: z.infer<typeof quoteSchema>, existing?: Quote) {
  if (body.validUntil && body.validUntil < body.date) {
    throw new HttpError(400, '„ძალაშია -მდე“ თარიღი წინადადების თარიღზე ადრეა', 'validUntil');
  }
  const { validUntil, ...rest } = body;
  const { data, items } = await prepare(companyId, { ...rest, status: 'SENT', dueDate: null }, existing);
  const { status: _status, dueDate: _dueDate, ...quoteData } = data;
  return { data: { ...quoteData, validUntil: validUntil ? dayToDate(validUntil) : null }, items };
}

async function liveQuote(id: number): Promise<QuoteWithItems> {
  const quote = await prisma.quote.findFirst({ where: { id, deletedAt: null }, include: quoteInclude });
  if (!quote) throw notFound('წინადადება');
  return quote;
}

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

quotesRouter.get('/companies/:id/quotes/next-number', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  res.json({ number: await prisma.$transaction((tx) => peekNumber(tx, companyId, 'QUOTE')) });
});

quotesRouter.get('/companies/:id/quotes', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const { q } = parse(z.object({ q: z.string().optional() }), req.query);
  const quotes = await prisma.quote.findMany({
    where: { companyId, deletedAt: null },
    include: { invoices: quoteInclude.invoices },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
  });
  const today = todayIso();
  const needle = (q ?? '').trim().toLocaleLowerCase('ka');
  const items: QuoteListItem[] = quotes
    .map((quote) => {
      const validUntil = quote.validUntil ? isoDay(quote.validUntil) : null;
      return {
        id: quote.id,
        number: quote.number,
        date: isoDay(quote.date),
        validUntil,
        expired: validUntil !== null && validUntil < today,
        customerName: quote.customerName,
        currency: quote.currency as Currency,
        total: quote.total,
        invoice: quote.invoices[0] ?? null,
      };
    })
    .filter((quote) => !needle || `${quote.number} ${quote.customerName}`.toLocaleLowerCase('ka').includes(needle));
  res.json(items);
});

quotesRouter.post('/companies/:id/quotes', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const body = parse(quoteSchema, req.body);
  const { data, items } = await prepareQuote(companyId, body);
  try {
    const quote = await prisma.$transaction(async (tx) => {
      const number = await numberForNew(tx, companyId, 'QUOTE', body.number, quoteTaken);
      return tx.quote.create({ data: { ...data, companyId, number, items: { create: items } }, include: quoteInclude });
    });
    res.status(201).json(toQuoteDto(quote));
  } catch (error) {
    if (isUniqueViolation(error)) throw quoteTaken();
    throw error;
  }
});

quotesRouter.get('/quotes/:id', async (req, res) => {
  res.json(toQuoteDto(await liveQuote(idParam(req.params.id))));
});

quotesRouter.put('/quotes/:id', async (req, res) => {
  const existing = await liveQuote(idParam(req.params.id));
  const body = parse(quoteSchema, req.body);
  const { data, items } = await prepareQuote(existing.companyId, body, existing);
  const number = body.number ?? existing.number;
  if (number !== existing.number) {
    const taken = await prisma.quote.findUnique({ where: { companyId_number: { companyId: existing.companyId, number } } });
    if (taken) throw quoteTaken();
  }
  const quote = await prisma.$transaction(async (tx) => {
    await tx.quoteItem.deleteMany({ where: { quoteId: existing.id } });
    return tx.quote.update({ where: { id: existing.id }, data: { ...data, number, items: { create: items } }, include: quoteInclude });
  });
  res.json(toQuoteDto(quote));
});

/** Deleting keeps the record (hidden), so its number is never given to another quote. */
quotesRouter.delete('/quotes/:id', async (req, res) => {
  const quote = await liveQuote(idParam(req.params.id));
  await prisma.quote.update({ where: { id: quote.id }, data: { deletedAt: new Date() } });
  res.status(204).end();
});

/** One click: an invoice with everything from the quote, a new invoice number and today's date. */
quotesRouter.post('/quotes/:id/convert', async (req, res) => {
  const quote = await liveQuote(idParam(req.params.id));
  if (quote.invoices[0]) {
    throw new HttpError(409, `ამ წინადადებიდან უკვე შექმნილია ინვოისი № ${quote.invoices[0].number}`, undefined, {
      invoice: quote.invoices[0],
    });
  }

  const body: InvoiceBody = {
    status: 'SENT',
    number: null,
    date: todayIso(),
    dueDate: null,
    customerId: quote.customerId,
    bankAccountId: quote.bankAccountId,
    currency: quote.currency as Currency,
    vatMode: quote.vatMode as VatMode,
    language: quote.language as Language,
    discountType: quote.discountType as DiscountType | null,
    discountValue: quote.discountValue,
    paymentTerms: quote.paymentTerms,
    deliveryTerms: quote.deliveryTerms,
    note: quote.note,
    items: [...quote.items]
      .sort((a, b) => a.position - b.position)
      .map((item) => ({
        productId: item.productId,
        name: item.name,
        unit: item.unit,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountType: item.discountType as DiscountType | null,
        discountValue: item.discountValue,
      })),
  };
  // The quote's bank details come along even if that account was deleted since.
  const { data, items } = await prepare(quote.companyId, body, quote);

  const invoice = await prisma.$transaction(async (tx) => {
    const number = await numberForNew(tx, quote.companyId, 'INVOICE', null, quoteTaken);
    // Checked again here, after the number reservation took the write lock: two clicks at once
    // must not create two invoices.
    const already = await tx.invoice.findFirst({ where: { quoteId: quote.id, deletedAt: null }, select: { id: true, number: true } });
    if (already) {
      throw new HttpError(409, `ამ წინადადებიდან უკვე შექმნილია ინვოისი № ${already.number}`, undefined, { invoice: already });
    }
    return tx.invoice.create({
      data: { ...data, vatRateBp: quote.vatRateBp, companyId: quote.companyId, number, quoteId: quote.id, items: { create: items } },
      include: invoiceInclude,
    });
  });
  res.status(201).json(toInvoiceDto(invoice));
});
