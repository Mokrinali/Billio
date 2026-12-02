import { daysBetweenIso, formatMoney, isoToDisplay, toIsoDate, type ReminderItem, type RemindersDto } from '@billio/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { formatDateTime } from './EmailHistoryCard.tsx';
import { SendEmailDialog } from './SendEmailDialog.tsx';

interface RemindersCardProps {
  companyId: number;
  /** Changes when the invoice list reloads, so the lists stay in step with it. */
  version: number;
  onSent: (message: string) => void;
}

/**
 * "Due within 3 days" and "overdue" lists. Reminders are never sent by themselves:
 * the button opens a ready email that the user checks and sends.
 */
export function RemindersCard({ companyId, version, onSent }: RemindersCardProps) {
  const [reminders, setReminders] = useState<RemindersDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState<ReminderItem | null>(null);

  useEffect(() => {
    api
      .get<RemindersDto>(`/companies/${companyId}/reminders`)
      .then((loaded) => {
        setReminders(loaded);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [companyId, version]);

  if (error) return <p className="banner banner--error">შეხსენებები ვერ ჩაიტვირთა: {error}</p>;
  if (!reminders || (reminders.dueSoon.length === 0 && reminders.overdue.length === 0)) return null;

  const today = toIsoDate(new Date());

  return (
    <section className="reminders" aria-label="შეხსენებები">
      <ReminderList
        title="ვადა გადის 3 დღეში"
        items={reminders.dueSoon}
        empty="უახლოეს დღეებში ვადა არცერთს არ გასდის."
        describe={(item) => {
          const days = daysBetweenIso(today, item.dueDate!);
          return days === 0 ? 'ვადა დღეს გადის' : `ვადა: ${isoToDisplay(item.dueDate!)} (${days} დღეში)`;
        }}
        onRemind={setSending}
      />
      <ReminderList
        title="ვადაგადაცილებული"
        tone="overdue"
        items={reminders.overdue}
        empty="ვადაგადაცილებული ინვოისი არ არის."
        describe={(item) => `ვადა: ${isoToDisplay(item.dueDate!)} (${daysBetweenIso(item.dueDate!, today)} დღით გადაცილებული)`}
        onRemind={setSending}
      />
      <SendEmailDialog
        invoiceId={sending?.id ?? null}
        kind="REMINDER"
        onClose={() => setSending(null)}
        onSent={(_invoice, to) => {
          const number = sending?.number ?? '';
          setSending(null);
          onSent(`შეხსენება გაიგზავნა: № ${number}, ${to}`);
        }}
      />
    </section>
  );
}

function ReminderList({
  title,
  tone,
  items,
  empty,
  describe,
  onRemind,
}: {
  title: string;
  tone?: 'overdue';
  items: ReminderItem[];
  empty: string;
  describe: (item: ReminderItem) => string;
  onRemind: (item: ReminderItem) => void;
}) {
  return (
    <div className={tone ? `reminder-list reminder-list--${tone}` : 'reminder-list'}>
      <h2 className="reminder-list__title">
        {title} <span className="reminder-list__count">{items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="reminder-list__items">
          {items.map((item) => (
            <li key={item.id} className="reminder-item">
              <div className="reminder-item__text">
                <span>
                  <Link to={`/invoices/${item.id}/edit`} className="invoice-number">
                    № {item.number}
                  </Link>{' '}
                  {item.customerName}
                </span>
                <b>{formatMoney(item.remaining, item.currency)}</b>
                <span className="muted">{describe(item)}</span>
                {item.lastReminderAt && <span className="muted">შეხსენება გაიგზავნა {formatDateTime(item.lastReminderAt)}</span>}
              </div>
              <Button variant="secondary" onClick={() => onRemind(item)}>
                შეხსენების გაგზავნა
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
