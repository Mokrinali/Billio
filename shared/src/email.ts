// Sending invoices and payment reminders by email. Nothing is ever sent automatically:
// the app only lists what needs attention and prepares the text.
import type { Language } from './constants.ts';
import { addDaysIso } from './date.ts';
import { displayStatus, type StatusInput } from './invoiceStatus.ts';

export const EMAIL_KINDS = ['INVOICE', 'REMINDER'] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

export const EMAIL_KIND_LABEL: Record<EmailKind, string> = {
  INVOICE: 'ინვოისის გაგზავნა',
  REMINDER: 'შეხსენება',
};

export const EMAIL_LANGUAGES = ['KA', 'EN'] as const;
export type EmailLanguage = (typeof EMAIL_LANGUAGES)[number];

export const EMAIL_LANGUAGE_LABEL: Record<EmailLanguage, string> = { KA: 'ქართული', EN: 'English' };

/** A bilingual invoice is written to in Georgian. */
export function emailLanguageFor(language: Language): EmailLanguage {
  return language === 'EN' ? 'EN' : 'KA';
}

/** Words in braces are replaced when the email is prepared. The same words work in both languages. */
export const EMAIL_TEMPLATE_TOKENS = {
  '{მყიდველი}': 'მყიდველის სახელი',
  '{ინვოისი}': 'ინვოისის ნომერი',
  '{თანხა}': 'თანხა ვალუტით (შეხსენებაში: დარჩენილი)',
  '{ვადა}': 'გადახდის ვადა',
  '{გამყიდველი}': 'კომპანიის სახელი',
} as const;

export interface EmailTemplateText {
  subject: string;
  body: string;
}

export const DEFAULT_EMAIL_TEMPLATES: Record<EmailKind, Record<EmailLanguage, EmailTemplateText>> = {
  INVOICE: {
    KA: {
      subject: 'ინვოისი № {ინვოისი} — {გამყიდველი}',
      body:
        'გამარჯობა, {მყიდველი}!\n\n' +
        'გიგზავნით ინვოისს № {ინვოისი}, თანხით {თანხა}. გადახდის ვადა: {ვადა}.\n' +
        'ინვოისი მიმაგრებულია PDF ფაილად.\n\n' +
        'პატივისცემით,\n{გამყიდველი}',
    },
    EN: {
      subject: 'Invoice No. {ინვოისი} from {გამყიდველი}',
      body:
        'Dear {მყიდველი},\n\n' +
        'Please find attached invoice No. {ინვოისი} for {თანხა}. Payment is due by {ვადა}.\n\n' +
        'Kind regards,\n{გამყიდველი}',
    },
  },
  REMINDER: {
    KA: {
      subject: 'შეხსენება: ინვოისი № {ინვოისი}',
      body:
        'გამარჯობა, {მყიდველი}!\n\n' +
        'გახსენებთ, რომ ინვოისი № {ინვოისი} გადასახდელია. დარჩენილი თანხა: {თანხა}, გადახდის ვადა: {ვადა}.\n' +
        'ინვოისი თანდართულია. თუ თანხა უკვე გადაიხადეთ, გთხოვთ, ეს წერილი უგულებელყოთ.\n\n' +
        'პატივისცემით,\n{გამყიდველი}',
    },
    EN: {
      subject: 'Reminder: invoice No. {ინვოისი}',
      body:
        'Dear {მყიდველი},\n\n' +
        'This is a friendly reminder that invoice No. {ინვოისი} is awaiting payment. Amount due: {თანხა}, due date: {ვადა}.\n' +
        'The invoice is attached. If you have already paid, please disregard this message.\n\n' +
        'Kind regards,\n{გამყიდველი}',
    },
  },
};

export interface EmailTemplateValues {
  customer: string;
  invoiceNumber: string;
  /** e.g. "7,200.00 ₾" */
  amount: string;
  /** dd.mm.yyyy, or empty when the invoice has no due date */
  dueDate: string;
  company: string;
}

export function fillEmailTemplate(text: string, values: EmailTemplateValues): string {
  return text
    .replaceAll('{მყიდველი}', values.customer)
    .replaceAll('{ინვოისი}', values.invoiceNumber)
    .replaceAll('{თანხა}', values.amount)
    .replaceAll('{ვადა}', values.dueDate || '—')
    .replaceAll('{გამყიდველი}', values.company);
}

const EMAIL_PATTERN = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/;

export function isEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value);
}

/** "a@x.ge, b@y.com" -> both addresses. Separators: comma, semicolon, spaces. */
export function parseRecipients(text: string): { emails: string[]; invalid: string[] } {
  const parts = text
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const part of parts) {
    if (!isEmail(part)) invalid.push(part);
    else if (!emails.some((email) => email.toLowerCase() === part.toLowerCase())) emails.push(part);
  }
  return { emails, invalid };
}

/** "Due within 3 days" includes today and the next three days. */
export const REMINDER_DAYS_AHEAD = 3;

export type ReminderGroup = 'DUE_SOON' | 'OVERDUE';

/**
 * Which reminder list an invoice belongs to, if any.
 * - OVERDUE: the due date has passed and it is not paid.
 * - DUE_SOON: sent, unpaid, and due today or within the next three days.
 * Drafts and paid invoices never need a reminder.
 */
export function reminderGroup(invoice: StatusInput, today: string): ReminderGroup | null {
  const status = displayStatus(invoice, today);
  if (status === 'OVERDUE') return 'OVERDUE';
  if (status !== 'SENT' || !invoice.dueDate) return null;
  return invoice.dueDate <= addDaysIso(today, REMINDER_DAYS_AHEAD) ? 'DUE_SOON' : null;
}
