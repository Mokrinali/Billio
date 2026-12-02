// Email: test message, text templates, sending an invoice or a reminder, history, and the reminder lists.
// Nothing here runs on its own: every email is sent because the user pressed a button.
import {
  DEFAULT_EMAIL_TEMPLATES,
  EMAIL_KINDS,
  EMAIL_LANGUAGES,
  emailLanguageFor,
  fillEmailTemplate,
  formatMoney,
  isEmail,
  isoToDisplay,
  parseRecipients,
  reminderGroup,
  type Currency,
  type Language,
  type EmailDraftDto,
  type EmailKind,
  type EmailLanguage,
  type EmailLogDto,
  type EmailTemplateDto,
  type EmailTemplateText,
  type InvoiceStatus,
  type ReminderItem,
  type RemindersDto,
} from '@billio/shared';
import type { Company, EmailLog } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { loadInvoiceDocument, pdfFileName } from '../document/invoiceDocument.ts';
import { renderPdf } from '../document/pdf.ts';
import { HttpError, idParam, notFound, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';
import { MailError, sendMail } from '../services/mailer.ts';
import { invoiceInclude, isoDay, todayIso, toInvoiceDto } from './invoices.ts';

export const emailRouter = Router();

const kindSchema = z.enum(EMAIL_KINDS, 'უცნობი მეილის ტიპი');
const languageSchema = z.enum(EMAIL_LANGUAGES, 'უცნობი ენა');

/** Turns a failed send into a 502 the browser shows as is. */
function mailFailed(error: unknown): never {
  if (error instanceof MailError) throw new HttpError(502, error.message);
  throw error;
}

// ---------- Test message ----------

emailRouter.post('/companies/:id/smtp/test', async (req, res) => {
  const company = await getCompanyOr404(idParam(req.params.id));
  const { to } = parse(
    z.object({ to: z.string().trim().refine(isEmail, 'მიუთითე სწორი მეილი') }).strict(),
    req.body,
  );
  try {
    await sendMail(company, {
      to: [to],
      subject: 'Billio: სატესტო მეილი',
      text: `ეს სატესტო მეილია Billio-დან.\nთუ ის მიიღე, მეილის პარამეტრები სწორია და ინვოისების გაგზავნა შეგიძლია.\n\n${company.name}`,
    });
  } catch (error) {
    mailFailed(error);
  }
  res.json({ ok: true });
});

// ---------- Templates ----------

async function templateFor(companyId: number, kind: EmailKind, language: EmailLanguage): Promise<EmailTemplateText & { isDefault: boolean }> {
  const stored = await prisma.emailTemplate.findUnique({ where: { companyId_kind_language: { companyId, kind, language } } });
  return stored ? { subject: stored.subject, body: stored.body, isDefault: false } : { ...DEFAULT_EMAIL_TEMPLATES[kind][language], isDefault: true };
}

emailRouter.get('/companies/:id/email-templates', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const result: EmailTemplateDto[] = [];
  for (const kind of EMAIL_KINDS) {
    for (const language of EMAIL_LANGUAGES) result.push({ kind, language, ...(await templateFor(companyId, kind, language)) });
  }
  res.json(result);
});

const templateSchema = z
  .object({
    subject: z.string().trim().min(1, 'სათაური ცარიელია').max(300, 'მაქსიმუმ 300 სიმბოლო'),
    body: z.string().trim().min(1, 'ტექსტი ცარიელია').max(5000, 'მაქსიმუმ 5000 სიმბოლო'),
  })
  .strict();

emailRouter.put('/companies/:id/email-templates/:kind/:language', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const kind = parse(kindSchema, req.params.kind);
  const language = parse(languageSchema, req.params.language);
  const text = parse(templateSchema, req.body);
  await prisma.emailTemplate.upsert({
    where: { companyId_kind_language: { companyId, kind, language } },
    create: { companyId, kind, language, ...text },
    update: text,
  });
  const dto: EmailTemplateDto = { kind, language, ...text, isDefault: false };
  res.json(dto);
});

/** Back to the standard text. */
emailRouter.delete('/companies/:id/email-templates/:kind/:language', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const kind = parse(kindSchema, req.params.kind);
  const language = parse(languageSchema, req.params.language);
  await prisma.emailTemplate.deleteMany({ where: { companyId, kind, language } });
  const dto: EmailTemplateDto = { kind, language, ...DEFAULT_EMAIL_TEMPLATES[kind][language], isDefault: true };
  res.json(dto);
});

// ---------- Preparing and sending ----------

async function liveInvoice(id: number) {
  const invoice = await prisma.invoice.findFirst({ where: { id, deletedAt: null }, include: { ...invoiceInclude, customer: true } });
  if (!invoice) throw notFound('ინვოისი');
  return invoice;
}

type LoadedInvoice = Awaited<ReturnType<typeof liveInvoice>>;

/** A draft can be sent only when it is complete; sending makes it a sent invoice. */
function ensureSendable(invoice: LoadedInvoice, kind: EmailKind) {
  if (invoice.status === 'DRAFT' && (!invoice.customerId || invoice.total === 0)) {
    throw new HttpError(409, 'მონახაზი ჯერ არ არის დასრულებული: შეავსე მყიდველი და პოზიციები და შეინახე.');
  }
  if (kind === 'REMINDER' && invoice.status === 'DRAFT') {
    throw new HttpError(409, 'მონახაზზე შეხსენება არ იგზავნება. ჯერ ინვოისი გაგზავნე.');
  }
}

async function draftFor(invoice: LoadedInvoice, company: Company, kind: EmailKind, language: EmailLanguage): Promise<EmailDraftDto> {
  const dto = toInvoiceDto(invoice);
  // A reminder asks for what is still unpaid.
  const amount = kind === 'REMINDER' ? Math.max(0, dto.total - dto.paid) : dto.total;
  const values = {
    customer: invoice.customerName,
    invoiceNumber: invoice.number,
    amount: formatMoney(amount, invoice.currency as Currency),
    dueDate: dto.dueDate ? isoToDisplay(dto.dueDate) : '',
    company: company.name,
  };
  const template = await templateFor(company.id, kind, language);
  return {
    kind,
    language,
    to: invoice.customer?.email ?? '',
    subject: fillEmailTemplate(template.subject, values),
    body: fillEmailTemplate(template.body, values),
    attachmentName: pdfFileName(dto),
  };
}

emailRouter.get('/invoices/:id/email-draft', async (req, res) => {
  const invoice = await liveInvoice(idParam(req.params.id));
  const kind = parse(kindSchema.default('INVOICE'), req.query.kind);
  const language = parse(languageSchema.optional(), req.query.language) ?? emailLanguageFor(invoice.language as Language);
  ensureSendable(invoice, kind);
  const company = await getCompanyOr404(invoice.companyId);
  res.json(await draftFor(invoice, company, kind, language));
});

const sendSchema = z
  .object({
    kind: kindSchema,
    to: z.string().max(1000, 'ძალიან ბევრი მისამართი'),
    subject: z.string().trim().min(1, 'სათაური ცარიელია').max(300, 'მაქსიმუმ 300 სიმბოლო'),
    body: z.string().trim().min(1, 'ტექსტი ცარიელია').max(10000, 'ტექსტი ძალიან გრძელია'),
  })
  .strict();

emailRouter.post('/invoices/:id/email', async (req, res) => {
  const invoice = await liveInvoice(idParam(req.params.id));
  const body = parse(sendSchema, req.body);
  const { emails, invalid } = parseRecipients(body.to);
  if (invalid.length > 0) throw new HttpError(400, `არასწორი მისამართი: ${invalid.join(', ')}`, 'to');
  if (emails.length === 0) throw new HttpError(400, 'მიუთითე მიმღების მეილი', 'to');
  if (emails.length > 10) throw new HttpError(400, 'მაქსიმუმ 10 მიმღები', 'to');
  ensureSendable(invoice, body.kind);
  const company = await getCompanyOr404(invoice.companyId);

  // The attachment is the invoice as it is now.
  const { html, invoice: dto } = await loadInvoiceDocument(invoice.id, 'pdf');
  const pdf = await renderPdf(html, dto.number);

  const log = { invoiceId: invoice.id, kind: body.kind, recipient: emails.join(', '), subject: body.subject };
  try {
    await sendMail(company, {
      to: emails,
      subject: body.subject,
      text: body.body,
      attachments: [{ filename: pdfFileName(dto), content: pdf, contentType: 'application/pdf' }],
    });
  } catch (error) {
    // Failed attempts are kept too, so the history shows what went wrong.
    if (error instanceof MailError) await prisma.emailLog.create({ data: { ...log, success: false, error: error.message } });
    mailFailed(error);
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.emailLog.create({ data: { ...log, success: true, sentAt: now } });
    if (body.kind === 'INVOICE') {
      // A draft becomes sent; a paid invoice stays paid.
      await tx.invoice.update({
        where: { id: invoice.id },
        data: { sentAt: now, ...(invoice.status === 'DRAFT' ? { status: 'SENT' } : {}) },
      });
    }
  });
  const updated = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id }, include: invoiceInclude });
  res.json(toInvoiceDto(updated));
});

// ---------- History ----------

function toEmailLogDto(log: EmailLog): EmailLogDto {
  return {
    id: log.id,
    kind: log.kind as EmailKind,
    recipient: log.recipient,
    subject: log.subject,
    sentAt: log.sentAt.toISOString(),
    success: log.success,
    error: log.error,
  };
}

emailRouter.get('/invoices/:id/emails', async (req, res) => {
  const invoice = await liveInvoice(idParam(req.params.id));
  const logs = await prisma.emailLog.findMany({ where: { invoiceId: invoice.id }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }] });
  res.json(logs.map(toEmailLogDto));
});

// ---------- Reminder lists ----------

emailRouter.get('/companies/:id/reminders', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const today = todayIso();
  const invoices = await prisma.invoice.findMany({
    where: { companyId, deletedAt: null, status: 'SENT', dueDate: { not: null } },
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
      emailLogs: { where: { kind: 'REMINDER', success: true }, select: { sentAt: true }, orderBy: { sentAt: 'desc' }, take: 1 },
    },
  });

  const result: RemindersDto = { dueSoon: [], overdue: [] };
  for (const invoice of invoices) {
    const paid = invoice.payments.reduce((sum, payment) => sum + payment.amount, 0);
    const state = { status: invoice.status as InvoiceStatus, dueDate: isoDay(invoice.dueDate!), total: invoice.total, paid };
    const group = reminderGroup(state, today);
    if (!group) continue;
    const item: ReminderItem = {
      id: invoice.id,
      number: invoice.number,
      date: isoDay(invoice.date),
      dueDate: state.dueDate,
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      currency: invoice.currency as Currency,
      total: invoice.total,
      paid,
      remaining: Math.max(0, invoice.total - paid),
      status: state.status,
      displayStatus: group === 'OVERDUE' ? 'OVERDUE' : 'SENT',
      lastReminderAt: invoice.emailLogs[0]?.sentAt.toISOString() ?? null,
    };
    (group === 'OVERDUE' ? result.overdue : result.dueSoon).push(item);
  }
  // Soonest first; the longest overdue first.
  const byDue = (a: ReminderItem, b: ReminderItem) => a.dueDate!.localeCompare(b.dueDate!) || a.number.localeCompare(b.number);
  result.dueSoon.sort(byDue);
  result.overdue.sort(byDue);
  res.json(result);
});
