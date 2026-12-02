// The invoice archive: list with search, filters and sorting, summary cards, statuses, payments,
// deletion and the Excel register.
import {
  DISPLAY_STATUS_LABEL,
  displayStatus,
  isIsoDate,
  isoToDisplay,
  remainingAmount,
  type Currency,
  type DisplayStatus,
  type InvoiceListItem,
  type InvoiceSortKey,
  type InvoiceStatus,
  type InvoiceSummary,
  type PaymentDto,
  type SummaryBucket,
} from '@billio/shared';
import type { Payment } from '@prisma/client';
import ExcelJS from 'exceljs';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { attachmentName, toBuffer, XLSX_MIME } from '../excel.ts';
import { HttpError, idParam, notFound, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';
import { dayToDate, ensureNoLiveAct, invoiceInclude, isoDay, todayIso, toInvoiceDto } from './invoices.ts';

export const invoiceArchiveRouter = Router();

// ---------- Loading and filtering ----------

async function listFor(companyId: number, today: string): Promise<InvoiceListItem[]> {
  const invoices = await prisma.invoice.findMany({
    where: { companyId, deletedAt: null },
    select: {
      id: true,
      number: true,
      date: true,
      dueDate: true,
      customerId: true,
      customerName: true,
      currency: true,
      total: true,
      status: true,
      payments: { select: { amount: true } },
    },
  });
  return invoices.map((invoice) => {
    const paid = invoice.payments.reduce((sum, payment) => sum + payment.amount, 0);
    const state = {
      status: invoice.status as InvoiceStatus,
      dueDate: invoice.dueDate ? isoDay(invoice.dueDate) : null,
      total: invoice.total,
      paid,
    };
    return {
      id: invoice.id,
      number: invoice.number,
      date: isoDay(invoice.date),
      dueDate: state.dueDate,
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      currency: invoice.currency as Currency,
      total: invoice.total,
      paid,
      remaining: remainingAmount(state, today),
      status: state.status,
      displayStatus: displayStatus(state, today),
    };
  });
}

const listQuery = z.object({
  q: z.string().optional(),
  status: z.enum(['DRAFT', 'SENT', 'PAID', 'OVERDUE']).optional(),
  from: z.string().refine(isIsoDate, 'არასწორი თარიღი').optional(),
  to: z.string().refine(isIsoDate, 'არასწორი თარიღი').optional(),
  customerId: z.coerce.number().int().positive().optional(),
  sort: z.enum(['number', 'date', 'customer', 'total', 'status']).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
});

const STATUS_ORDER: Record<DisplayStatus, number> = { OVERDUE: 0, SENT: 1, DRAFT: 2, PAID: 3 };
const collator = new Intl.Collator('ka', { numeric: true, sensitivity: 'base' });

function filterAndSort(items: InvoiceListItem[], query: z.infer<typeof listQuery>): InvoiceListItem[] {
  const needle = (query.q ?? '').trim().toLocaleLowerCase('ka');
  const filtered = items.filter((item) => {
    if (query.status && item.displayStatus !== query.status) return false;
    if (query.from && item.date < query.from) return false;
    if (query.to && item.date > query.to) return false;
    if (query.customerId && item.customerId !== query.customerId) return false;
    if (needle) {
      // Number, customer, or date as shown (dd.mm.yyyy) or stored (yyyy-mm-dd).
      const haystack = [item.number, item.customerName, isoToDisplay(item.date), item.date].join(' ').toLocaleLowerCase('ka');
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });

  const sort: InvoiceSortKey = query.sort ?? 'date';
  const direction = (query.dir ?? (sort === 'date' || sort === 'number' || sort === 'total' ? 'desc' : 'asc')) === 'asc' ? 1 : -1;
  const compare: Record<InvoiceSortKey, (a: InvoiceListItem, b: InvoiceListItem) => number> = {
    number: (a, b) => collator.compare(a.number, b.number),
    date: (a, b) => a.date.localeCompare(b.date) || collator.compare(a.number, b.number),
    customer: (a, b) => collator.compare(a.customerName, b.customerName),
    total: (a, b) => a.total - b.total,
    status: (a, b) => STATUS_ORDER[a.displayStatus] - STATUS_ORDER[b.displayStatus],
  };
  return filtered.sort((a, b) => direction * compare[sort](a, b) || b.id - a.id);
}

function queryOf(req: Request) {
  return parse(listQuery, req.query);
}

// ---------- Routes ----------

invoiceArchiveRouter.get('/companies/:id/invoices', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const query = queryOf(req);
  res.json(filterAndSort(await listFor(companyId, todayIso()), query));
});

invoiceArchiveRouter.get('/companies/:id/invoices/summary', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const today = todayIso();
  const month = today.slice(0, 7);
  const items = await listFor(companyId, today);

  const bucket = (): SummaryBucket => ({ count: 0, totals: {} });
  const add = (target: SummaryBucket, currency: Currency, amount: number) => {
    target.count += 1;
    target.totals[currency] = (target.totals[currency] ?? 0) + amount;
  };
  const summary: InvoiceSummary = { issuedThisMonth: bucket(), outstanding: bucket(), overdue: bucket() };
  for (const item of items) {
    if (item.displayStatus !== 'DRAFT' && item.date.startsWith(month)) add(summary.issuedThisMonth, item.currency, item.total);
    if (item.remaining > 0) add(summary.outstanding, item.currency, item.remaining);
    if (item.displayStatus === 'OVERDUE') add(summary.overdue, item.currency, item.remaining);
  }
  res.json(summary);
});

invoiceArchiveRouter.get('/companies/:id/invoices/export.xlsx', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const items = filterAndSort(await listFor(companyId, todayIso()), queryOf(req));

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('ინვოისები', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: 'ნომერი', key: 'number', width: 18 },
    { header: 'თარიღი', key: 'date', width: 12, style: { numFmt: 'dd.mm.yyyy' } },
    { header: 'გადახდის ვადა', key: 'dueDate', width: 14, style: { numFmt: 'dd.mm.yyyy' } },
    { header: 'მყიდველი', key: 'customer', width: 36 },
    { header: 'ვალუტა', key: 'currency', width: 9 },
    { header: 'თანხა', key: 'total', width: 14, style: { numFmt: '#,##0.00' } },
    { header: 'გადახდილი', key: 'paid', width: 14, style: { numFmt: '#,##0.00' } },
    { header: 'დარჩენილი', key: 'remaining', width: 14, style: { numFmt: '#,##0.00' } },
    { header: 'სტატუსი', key: 'status', width: 18 },
  ];
  sheet.getRow(1).font = { bold: true };
  for (const item of items) {
    sheet.addRow({
      number: item.number,
      date: dayToDate(item.date),
      dueDate: item.dueDate ? dayToDate(item.dueDate) : null,
      customer: item.customerName,
      currency: item.currency,
      total: item.total / 100,
      paid: item.paid / 100,
      remaining: item.remaining / 100,
      status: DISPLAY_STATUS_LABEL[item.displayStatus],
    });
  }
  res.setHeader('Content-Type', XLSX_MIME);
  res.setHeader('Content-Disposition', attachmentName('invoices'));
  res.send(await toBuffer(workbook));
});

async function liveInvoice(id: number) {
  const invoice = await prisma.invoice.findFirst({ where: { id, deletedAt: null }, include: invoiceInclude });
  if (!invoice) throw notFound('ინვოისი');
  return invoice;
}

/** Manual status change. "Overdue" is not a choice: it follows from the due date. */
invoiceArchiveRouter.patch('/invoices/:id/status', async (req, res) => {
  const invoice = await liveInvoice(idParam(req.params.id));
  const { status } = parse(z.object({ status: z.enum(['DRAFT', 'SENT', 'PAID'], 'უცნობი სტატუსი') }).strict(), req.body);
  const paid = invoice.payments.reduce((sum, payment) => sum + payment.amount, 0);

  if (status === 'DRAFT' && paid > 0) {
    throw new HttpError(409, 'ინვოისს აქვს ჩანიშნული გადახდა, ამიტომ მონახაზად ვერ დაბრუნდება.');
  }
  if (status === 'DRAFT') await ensureNoLiveAct(invoice.id, 'მონახაზად დასაბრუნებლად');
  // The same rules as saving a finished invoice: a buyer, a total above 0, every line with a quantity.
  if (
    status !== 'DRAFT' &&
    invoice.status === 'DRAFT' &&
    (!invoice.customerId || invoice.total === 0 || invoice.items.length === 0 || invoice.items.some((item) => item.quantity === 0))
  ) {
    throw new HttpError(409, 'მონახაზი ჯერ არ არის დასრულებული: გახსენი, შეავსე მყიდველი და პოზიციები და შეინახე.');
  }
  if (status === 'SENT' && invoice.total > 0 && paid >= invoice.total) {
    throw new HttpError(409, 'ინვოისი სრულად არის გადახდილი. ჯერ გადახდა წაშალე.');
  }

  const updated = await prisma.invoice.update({ where: { id: invoice.id }, data: { status }, include: invoiceInclude });
  res.json(toInvoiceDto(updated));
});

/** Deleting keeps the record (hidden), so its number is never given to another invoice. */
invoiceArchiveRouter.delete('/invoices/:id', async (req, res) => {
  const invoice = await liveInvoice(idParam(req.params.id));
  await ensureNoLiveAct(invoice.id, 'წასაშლელად');
  await prisma.invoice.update({ where: { id: invoice.id }, data: { deletedAt: new Date() } });
  res.status(204).end();
});

// ---------- Payments ----------

function toPaymentDto(payment: Payment): PaymentDto {
  return { id: payment.id, invoiceId: payment.invoiceId, date: isoDay(payment.date), amount: payment.amount, note: payment.note };
}

invoiceArchiveRouter.get('/invoices/:id/payments', async (req, res) => {
  const invoice = await liveInvoice(idParam(req.params.id));
  const payments = await prisma.payment.findMany({ where: { invoiceId: invoice.id }, orderBy: [{ date: 'asc' }, { id: 'asc' }] });
  res.json(payments.map(toPaymentDto));
});

invoiceArchiveRouter.post('/invoices/:id/payments', async (req, res) => {
  const invoice = await liveInvoice(idParam(req.params.id));
  const body = parse(
    z
      .object({
        date: z.string().refine(isIsoDate, 'თარიღი არასწორია'),
        amount: z.number('თანხა უნდა იყოს რიცხვი').int('თანხა არასწორია').positive('თანხა უნდა იყოს 0-ზე მეტი'),
        note: z.string().trim().max(500, 'მაქსიმუმ 500 სიმბოლო').default(''),
      })
      .strict(),
    req.body,
  );
  if (invoice.status === 'DRAFT') {
    throw new HttpError(409, 'მონახაზზე გადახდა ვერ ჩაინიშნება. ჯერ შეინახე ინვოისი.');
  }
  await prisma.$transaction(async (tx) => {
    // A write first takes the database's write lock, so the sum read next cannot change under us:
    // two payments sent at once must not together exceed the invoice.
    const current = await tx.invoice.update({ where: { id: invoice.id }, data: { updatedAt: new Date() }, select: { total: true } });
    const paid = (await tx.payment.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } }))._sum.amount ?? 0;
    const remaining = current.total - paid;
    if (body.amount > remaining) {
      throw new HttpError(400, `თანხა აღემატება დარჩენილს (${(remaining / 100).toFixed(2)})`, 'amount');
    }
    await tx.payment.create({ data: { invoiceId: invoice.id, date: dayToDate(body.date), amount: body.amount, note: body.note } });
    // Fully paid: the invoice becomes paid.
    if (paid + body.amount >= current.total) await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'PAID' } });
  });
  res.status(201).json(toInvoiceDto(await liveInvoice(invoice.id)));
});

invoiceArchiveRouter.delete('/payments/:id', async (req, res) => {
  const payment = await prisma.payment.findUnique({ where: { id: idParam(req.params.id) } });
  if (!payment) throw notFound('გადახდა');
  const invoice = await liveInvoice(payment.invoiceId);
  const paidBefore = invoice.payments.reduce((sum, p) => sum + p.amount, 0);
  const paidAfter = paidBefore - payment.amount;

  await prisma.$transaction(async (tx) => {
    await tx.payment.delete({ where: { id: payment.id } });
    // Paid because the payments covered it, and now they no longer do: back to unpaid (it may show
    // as overdue again). An invoice marked paid by hand, with only part paid, stays as the user set it.
    if (invoice.status === 'PAID' && paidBefore >= invoice.total && paidAfter < invoice.total) {
      await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'SENT' } });
    }
  });
  res.json(toInvoiceDto(await liveInvoice(invoice.id)));
});
