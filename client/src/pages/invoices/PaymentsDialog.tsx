import { formatMinor, formatMoney, isoToDisplay, parsePrice, toIsoDate, type InvoiceDto, type PaymentDto } from '@billio/shared';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { DATE_FORMAT_ERROR, DateField } from '../../components/DateField.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/Field.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';

interface PaymentsDialogProps {
  /** Invoice to record payments for; null closes the dialog. */
  invoiceId: number | null;
  onClose: () => void;
  /** Called with the invoice as it is after each change (status may have changed). */
  onChanged: (invoice: InvoiceDto) => void;
}

export function PaymentsDialog({ invoiceId, onClose, onChanged }: PaymentsDialogProps) {
  const [invoice, setInvoice] = useState<InvoiceDto | null>(null);
  const [payments, setPayments] = useState<PaymentDto[]>([]);
  const [date, setDate] = useState<string | null>(toIsoDate(new Date()));
  const [amount, setAmount] = useState('');
  /** The payment whose "delete" was clicked once and now waits for "yes". */
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [errors, setErrors] = useState<{ amount?: string; date?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [dateInvalid, setDateInvalid] = useState(false);
  // The invoice the dialog shows now: a slow answer for an earlier one must not replace it.
  const currentId = useRef<number | null>(null);

  const load = async (id: number) => {
    const [loadedInvoice, loadedPayments] = await Promise.all([
      api.get<InvoiceDto>(`/invoices/${id}`),
      api.get<PaymentDto[]>(`/invoices/${id}/payments`),
    ]);
    if (currentId.current === id) {
      setInvoice(loadedInvoice);
      setPayments(loadedPayments);
      setAmount(formatMinor(Math.max(0, loadedInvoice.total - loadedInvoice.paid)));
    }
    return loadedInvoice;
  };

  useEffect(() => {
    currentId.current = invoiceId;
    if (invoiceId === null) return;
    setInvoice(null);
    setErrors({});
    setConfirmingId(null);
    setDate(toIsoDate(new Date()));
    load(invoiceId).catch((e) => {
      if (currentId.current === invoiceId) setErrors({ form: errorMessage(e) });
    });
  }, [invoiceId]);

  const remaining = invoice ? Math.max(0, invoice.total - invoice.paid) : 0;

  const add = async () => {
    if (!invoice) return;
    const value = parsePrice(amount);
    if (value === null || value === 'invalid' || value === 0) {
      setErrors({ amount: 'ჩაწერე თანხა, მაგ. 150.00' });
      return;
    }
    if (dateInvalid) {
      setErrors({ date: DATE_FORMAT_ERROR });
      return;
    }
    if (!date) {
      setErrors({ date: 'თარიღი სავალდებულოა' });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await api.post<InvoiceDto>(`/invoices/${invoice.id}/payments`, { date, amount: value });
      onChanged(await load(invoice.id));
    } catch (e) {
      setErrors(e instanceof ApiError && e.field === 'amount' ? { amount: errorMessage(e) } : { form: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (payment: PaymentDto) => {
    if (!invoice) return;
    setBusy(true);
    setErrors({});
    try {
      await api.delete(`/payments/${payment.id}`);
      setConfirmingId(null);
      onChanged(await load(invoice.id));
    } catch (e) {
      setErrors({ form: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const money = (minor: number) => (invoice ? formatMoney(minor, invoice.currency) : '');

  return (
    <Dialog
      open={invoiceId !== null}
      busy={busy}
      wide
      title={invoice ? `გადახდები: № ${invoice.number}` : 'გადახდები'}
      onClose={onClose}
      onSubmit={remaining > 0 && invoice?.status !== 'DRAFT' ? () => void add() : undefined}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            დახურვა
          </Button>
          {remaining > 0 && invoice?.status !== 'DRAFT' && (
            <Button type="submit" disabled={busy}>
              გადახდის ჩანიშვნა
            </Button>
          )}
        </>
      }
    >
      {invoice && (
        <div className="stack">
          <div className="payment-summary">
            <div>
              <span className="muted">თანხა</span>
              <b>{money(invoice.total)}</b>
            </div>
            <div>
              <span className="muted">გადახდილი</span>
              <b data-paid>{money(invoice.paid)}</b>
            </div>
            <div>
              <span className="muted">დარჩენილი</span>
              <b data-remaining>{money(remaining)}</b>
            </div>
            <StatusBadge status={invoice.displayStatus} />
          </div>

          {payments.length > 0 && (
            <ul className="payment-list" aria-label="ჩანიშნული გადახდები">
              {payments.map((payment) => (
                <li key={payment.id} className="payment-list__item">
                  <span>{isoToDisplay(payment.date)}</span>
                  <b>{money(payment.amount)}</b>
                  {/* Asked once in the row: one stray click must not turn a paid invoice into an overdue one. */}
                  {confirmingId === payment.id ? (
                    <span className="payment-list__confirm">
                      <span>წაიშალოს?</span>
                      <Button variant="danger" disabled={busy} onClick={() => void remove(payment)}>
                        დიახ, წაშლა
                      </Button>
                      <Button variant="secondary" disabled={busy} onClick={() => setConfirmingId(null)}>
                        არა
                      </Button>
                    </span>
                  ) : (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => setConfirmingId(payment.id)}
                      aria-label={`გადახდის წაშლა: ${isoToDisplay(payment.date)}, ${money(payment.amount)}`}
                    >
                      წაშლა
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {invoice.status === 'DRAFT' ? (
            <p className="muted">მონახაზზე გადახდა ვერ ჩაინიშნება. ჯერ შეინახე ინვოისი.</p>
          ) : remaining > 0 ? (
            <div className="form-grid">
              <DateField label="გადახდის თარიღი" value={date} onChange={setDate} onInvalidChange={setDateInvalid} error={errors.date} />
              <Field
                label="თანხა"
                value={amount}
                inputMode="decimal"
                onChange={(event) => setAmount(event.target.value)}
                error={errors.amount}
                hint="ნაწილობრივი გადახდაც შეიძლება"
              />
            </div>
          ) : (
            <p className="muted">ინვოისი სრულად არის გადახდილი.</p>
          )}
        </div>
      )}
      {errors.form && (
        <p className="field__message field__message--error" role="alert">
          {errors.form}
        </p>
      )}
    </Dialog>
  );
}
