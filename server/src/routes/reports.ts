// Sales report for a period: JSON for the page, plus Excel and PDF exports.
import {
  buildReport,
  formatDate,
  isIsoDate,
  isoToDisplay,
  monthLabelFull,
  presetPeriod,
  reportPeriodError,
  type Currency,
  type InvoiceStatus,
  type ReportDto,
  type ReportInvoice,
} from '@billio/shared';
import ExcelJS from 'exceljs';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { contentDisposition } from '../document/invoiceDocument.ts';
import { renderPdf } from '../document/pdf.ts';
import { reportHtml } from '../document/reportHtml.ts';
import { toBuffer, XLSX_MIME } from '../excel.ts';
import { HttpError, idParam, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';
import { isoDay, todayIso } from './invoices.ts';

export const reportsRouter = Router();

const periodQuery = z.object({
  from: z.string().refine(isIsoDate, 'არასწორი თარიღი').optional(),
  to: z.string().refine(isIsoDate, 'არასწორი თარიღი').optional(),
});

async function reportFor(req: Request): Promise<{ report: ReportDto; companyName: string }> {
  const companyId = idParam(req.params.id);
  const company = await getCompanyOr404(companyId);
  const today = todayIso();
  const query = parse(periodQuery, req.query);
  const fallback = presetPeriod('thisYear', today);
  const from = query.from ?? fallback.from;
  const to = query.to ?? fallback.to;
  const problem = reportPeriodError(from, to);
  if (problem) throw new HttpError(400, problem);

  const invoices = await prisma.invoice.findMany({
    where: { companyId, deletedAt: null, status: { not: 'DRAFT' }, date: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) } },
    select: {
      date: true,
      dueDate: true,
      status: true,
      currency: true,
      total: true,
      customerId: true,
      customerName: true,
      payments: { select: { amount: true } },
      items: { select: { productId: true, name: true, unit: true, quantity: true, lineTotal: true } },
    },
  });
  const rows: ReportInvoice[] = invoices.map((invoice) => ({
    date: isoDay(invoice.date),
    dueDate: invoice.dueDate ? isoDay(invoice.dueDate) : null,
    status: invoice.status as InvoiceStatus,
    currency: invoice.currency as Currency,
    total: invoice.total,
    paid: invoice.payments.reduce((sum, payment) => sum + payment.amount, 0),
    customerId: invoice.customerId,
    customerName: invoice.customerName,
    items: invoice.items,
  }));
  return { report: buildReport(rows, from, to, today), companyName: company.name };
}

reportsRouter.get('/companies/:id/reports', async (req, res) => {
  res.json((await reportFor(req)).report);
});

const fileBase = (report: ReportDto) => `Billio_report_${report.from}_${report.to}`;

reportsRouter.get('/companies/:id/reports/export.xlsx', async (req, res) => {
  const { report, companyName } = await reportFor(req);
  const workbook = new ExcelJS.Workbook();
  const money = { numFmt: '#,##0.00' };
  const addSheet = (name: string, columns: { header: string; width: number; style?: Partial<ExcelJS.Style> }[], rows: unknown[][]) => {
    const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = columns.map((column) => ({ header: column.header, width: column.width, style: column.style ?? {} }));
    sheet.getRow(1).font = { bold: true };
    for (const row of rows) sheet.addRow(row);
    return sheet;
  };

  const summary = addSheet(
    'შეჯამება',
    [
      { header: 'ვალუტა', width: 10 },
      { header: 'ინვოისი', width: 10 },
      { header: 'გაყიდვები', width: 16, style: money },
      { header: 'გადახდილი', width: 16, style: money },
      { header: 'გადაუხდელი', width: 16, style: money },
    ],
    report.currencies.map((c) => [c.currency, c.invoiceCount, c.salesTotal / 100, c.paidTotal / 100, c.unpaidTotal / 100]),
  );
  summary.addRow([]);
  summary.addRow([`${companyName}, პერიოდი: ${isoToDisplay(report.from)} – ${isoToDisplay(report.to)}`]);
  summary.addRow([`შექმნილია: ${formatDate(new Date())}`]);

  addSheet(
    'თვეები',
    [
      { header: 'თვე', width: 18 },
      { header: 'ვალუტა', width: 10 },
      { header: 'ინვოისი', width: 10 },
      { header: 'გაყიდვები', width: 16, style: money },
    ],
    report.currencies.flatMap((c) => c.months.map((m) => [monthLabelFull(m.month), c.currency, m.count, m.total / 100])),
  );
  addSheet(
    'გადაუხდელი',
    [
      { header: 'მყიდველი', width: 36 },
      { header: 'ვალუტა', width: 10 },
      { header: 'ინვოისი', width: 10 },
      { header: 'გადაუხდელი', width: 16, style: money },
    ],
    report.currencies.flatMap((c) => c.unpaidByCustomer.map((row) => [row.name, c.currency, row.count, row.total / 100])),
  );
  addSheet(
    'ტოპ მყიდველები',
    [
      { header: '#', width: 5 },
      { header: 'მყიდველი', width: 36 },
      { header: 'ვალუტა', width: 10 },
      { header: 'ინვოისი', width: 10 },
      { header: 'თანხა', width: 16, style: money },
    ],
    report.currencies.flatMap((c) => c.topCustomers.map((row, index) => [index + 1, row.name, c.currency, row.count, row.total / 100])),
  );
  addSheet(
    'ტოპ პროდუქტები',
    [
      { header: '#', width: 5 },
      { header: 'დასახელება', width: 36 },
      { header: 'ერთეული', width: 12 },
      { header: 'რაოდენობა', width: 12, style: { numFmt: '#,##0.###' } },
      { header: 'ვალუტა', width: 10 },
      { header: 'თანხა', width: 16, style: money },
    ],
    report.currencies.flatMap((c) => c.topProducts.map((row, index) => [index + 1, row.name, row.unit, row.quantity / 1000, c.currency, row.total / 100])),
  );

  res.setHeader('Content-Type', XLSX_MIME);
  res.setHeader('Content-Disposition', contentDisposition(`${fileBase(report)}.xlsx`, 'attachment'));
  res.send(await toBuffer(workbook));
});

reportsRouter.get('/companies/:id/reports/export.pdf', async (req, res) => {
  const { report, companyName } = await reportFor(req);
  const pdf = await renderPdf(reportHtml(report, companyName), `${isoToDisplay(report.from)} – ${isoToDisplay(report.to)}`);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', contentDisposition(`${fileBase(report)}.pdf`, 'attachment'));
  res.send(pdf);
});
