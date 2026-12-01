export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue';

const STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'მონახაზი',
  sent: 'გაგზავნილი',
  paid: 'გადახდილი',
  overdue: 'ვადაგადაცილებული',
};

export function StatusBadge({ status }: { status: InvoiceStatus }) {
  return <span className={`status-badge status-badge--${status}`}>{STATUS_LABEL[status]}</span>;
}
