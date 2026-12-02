import { EMAIL_KIND_LABEL, formatDate, type EmailLogDto } from '@billio/shared';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Card } from '../../components/Card.tsx';

/** "01.12.2026 14:05" in this computer's time. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return `${formatDate(date)} ${time}`;
}

/** Emails sent for one invoice, newest first, failed attempts included. `version` reloads the list. */
export function EmailHistoryCard({ invoiceId, version }: { invoiceId: number; version: number }) {
  const [logs, setLogs] = useState<EmailLogDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<EmailLogDto[]>(`/invoices/${invoiceId}/emails`)
      .then((list) => {
        setLogs(list);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [invoiceId, version]);

  return (
    <Card title="გაგზავნილი მეილები">
      {error ? (
        <p className="field__message field__message--error">{error}</p>
      ) : logs === null ? (
        <p className="muted">იტვირთება…</p>
      ) : logs.length === 0 ? (
        <p className="muted">ეს ინვოისი მეილით ჯერ არ გაგზავნილა.</p>
      ) : (
        <ul className="email-history">
          {logs.map((log) => (
            <li key={log.id} className="email-history__item">
              <div className="email-history__head">
                <span className={log.success ? 'pill pill--primary' : 'pill pill--error'}>
                  {log.success ? EMAIL_KIND_LABEL[log.kind] : 'ვერ გაიგზავნა'}
                </span>
                <span className="muted">{formatDateTime(log.sentAt)}</span>
              </div>
              <span className="email-history__recipient">{log.recipient}</span>
              <span className="muted email-history__subject">{log.subject}</span>
              {!log.success && <span className="field__message field__message--error">{log.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
