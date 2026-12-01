// What status an invoice shows. "Overdue" is never stored: it follows from the due date and payments.
import type { InvoiceStatus } from './api.ts';

export type DisplayStatus = 'DRAFT' | 'SENT' | 'PAID' | 'OVERDUE';

export const DISPLAY_STATUS_LABEL: Record<DisplayStatus, string> = {
  DRAFT: 'მონახაზი',
  SENT: 'გაგზავნილი',
  PAID: 'გადახდილი',
  OVERDUE: 'ვადაგადაცილებული',
};

export interface StatusInput {
  status: InvoiceStatus;
  /** YYYY-MM-DD or null */
  dueDate: string | null;
  total: number;
  paid: number;
}

/**
 * - Draft stays a draft.
 * - Marked paid, or payments cover the total: paid.
 * - Otherwise overdue when the due date has passed (the due day itself still counts as on time).
 */
export function displayStatus(invoice: StatusInput, today: string): DisplayStatus {
  if (invoice.status === 'DRAFT') return 'DRAFT';
  if (invoice.status === 'PAID') return 'PAID';
  if (invoice.total > 0 && invoice.paid >= invoice.total) return 'PAID';
  if (invoice.dueDate && invoice.dueDate < today) return 'OVERDUE';
  return 'SENT';
}

/** Amount still to be paid; nothing for drafts and paid invoices. */
export function remainingAmount(invoice: StatusInput, today: string): number {
  const status = displayStatus(invoice, today);
  if (status === 'DRAFT' || status === 'PAID') return 0;
  return Math.max(0, invoice.total - invoice.paid);
}
