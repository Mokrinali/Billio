import {
  CURRENCIES,
  DISPLAY_STATUS_LABEL,
  LANGUAGES,
  VAT_MODES,
  formatIban,
  formatMoney,
  type CustomerDto,
  type InvoiceDto,
  type InvoiceInput,
  type ActDto,
  type QuoteDto,
  type QuoteInput,
} from '@billio/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { Combobox } from '../../components/Combobox.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { PaymentsDialog } from './PaymentsDialog.tsx';
import { EmailHistoryCard, formatDateTime } from './EmailHistoryCard.tsx';
import { RsCard } from './RsCard.tsx';
import { SendEmailDialog } from './SendEmailDialog.tsx';
import { DATE_FORMAT_ERROR, DateField } from '../../components/DateField.tsx';
import { useUnsavedChangesGuard } from '../../useUnsavedChangesGuard.ts';
import { Field } from '../../components/Field.tsx';
import { Select } from '../../components/Select.tsx';
import { TextAreaField } from '../../components/TextAreaField.tsx';
import { Page } from '../../layout/Page.tsx';
import { CustomerFormDialog } from '../customers/CustomerFormDialog.tsx';
import type { EditorData } from './InvoiceEditorPage.tsx';
import { downloadPdf, printDocument } from './invoiceFiles.ts';
import { InvoicePreview } from './InvoicePreview.tsx';
import { draftLineIndex, evaluate, hasErrors, toInput, type InvoiceDraft, type LineErrors } from './invoiceDraft.ts';
import { LineItems } from './LineItems.tsx';
import { TotalsCard } from './TotalsCard.tsx';

const CURRENCY_OPTIONS = CURRENCIES.map((value) => ({
  value,
  label: { GEL: 'ლარი (₾)', USD: 'დოლარი ($)', EUR: 'ევრო (€)' }[value],
}));
const VAT_OPTIONS = VAT_MODES.map((value) => ({
  value,
  label: { INCLUDED: 'ფასი მოიცავს დღგ-ს (18%)', ADDED: 'დღგ ემატება ფასს (18%)', NONE: 'დღგ-ს არგადამხდელი' }[value],
}));
const LANGUAGE_OPTIONS = LANGUAGES.map((value) => ({ value, label: { KA: 'ქართული', EN: 'English', BILINGUAL: 'ორენოვანი' }[value] }));

type FieldErrors = Partial<Record<'number' | 'date' | 'dueDate' | 'customerId' | 'bankAccountId' | 'items', string>>;

/** Done after saving: download the PDF, print, email, or (quotes) turn into an invoice. */
export type FollowUpAction = 'pdf' | 'print' | 'convert' | 'email';

interface InvoiceFormProps {
  data: EditorData;
  savedMessage?: string;
  /** A PDF or print requested together with saving; `token` makes each request unique. */
  followUp?: { action: FollowUpAction; token: number };
  onFollowUpDone: () => void;
  /** Returns the confirmation to show (e.g. 'ინვოისი შენახულია: № …'). */
  onSaved: (document: InvoiceDto | QuoteDto, status: InvoiceInput['status'], followUp?: FollowUpAction) => string;
  /** Status or payments changed outside the form (the form's text stays as typed). */
  onInvoiceChanged: (invoice: InvoiceDto) => void;
}

export function InvoiceForm({ data, savedMessage, followUp, onFollowUpDone, onSaved, onInvoiceChanged }: InvoiceFormProps) {
  const { company, products, accounts, paymentTerms, deliveryTerms, invoice, quote } = data;
  const isQuote = data.kind === 'quote';
  /** The saved invoice or quote shown in this form, or null for a new one. */
  const savedDoc = isQuote ? quote : invoice;
  const basePath = isQuote ? 'quotes' : 'invoices';
  const navigate = useNavigate();
  const [draft, setDraft] = useState<InvoiceDraft>(data.draft);
  const [customers, setCustomers] = useState<CustomerDto[]>(data.customers);
  const [customerText, setCustomerText] = useState(() => customers.find((c) => c.id === data.draft.customerId)?.name ?? savedDoc?.customerName ?? '');
  const [customerDialog, setCustomerDialog] = useState(false);
  const [editingNumber, setEditingNumber] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [serverLineErrors, setServerLineErrors] = useState<Record<number, LineErrors>>({});
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; text: string } | null>(
    savedMessage
      ? { kind: 'success', text: savedMessage }
      : data.copiedFrom
        ? { kind: 'success', text: `ასლი ინვოისიდან № ${data.copiedFrom}. ნომერი და თარიღი ახალია; შეამოწმე და შეინახე.` }
        : null,
  );
  const [saving, setSaving] = useState<InvoiceInput['status'] | null>(null);
  const [paymentsOpen, setPaymentsOpen] = useState(false);
  // Changing an invoice the customer may already have needs one confirmation per visit.
  const [pendingSave, setPendingSave] = useState<{ status: InvoiceInput['status']; followUp?: FollowUpAction } | null>(null);
  const [editConfirmed, setEditConfirmed] = useState(false);
  const issued = invoice !== null && invoice.status !== 'DRAFT';
  // The server refuses to change an invoice while an act repeats its details: say so up front.
  const lockedByAct = Boolean(invoice?.act);
  const [documentBusy, setDocumentBusy] = useState<FollowUpAction | null>(null);
  const busy = saving !== null || documentBusy !== null;
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailVersion, setEmailVersion] = useState(0);

  // Reload the form when the page receives a freshly saved invoice.
  const [shownDraft, setShownDraft] = useState(data.draft);
  if (shownDraft !== data.draft) {
    setShownDraft(data.draft);
    setDraft(data.draft);
    setEditingNumber(false);
    if (savedMessage) setBanner({ kind: 'success', text: savedMessage });
  }

  const [invalidDates, setInvalidDates] = useState({ date: false, dueDate: false });
  const onDateInvalid = useCallback((invalid: boolean) => setInvalidDates((current) => ({ ...current, date: invalid })), []);
  const onDueDateInvalid = useCallback((invalid: boolean) => setInvalidDates((current) => ({ ...current, dueDate: invalid })), []);

  const evaluation = useMemo(() => evaluate(draft), [draft]);
  const lineErrors = draft.items.map((_, index) => ({ ...serverLineErrors[index], ...evaluation.lineErrors[index] }));

  const set = (changes: Partial<InvoiceDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    // An error message is about the previous attempt; editing starts a new one.
    if (banner?.kind === 'error') setBanner(null);
    const touched = Object.keys(changes) as (keyof FieldErrors)[];
    if (touched.some((key) => fieldErrors[key])) {
      setFieldErrors((current) => {
        const next = { ...current };
        for (const key of touched) delete next[key];
        return next;
      });
    }
  };

  const customerOptions = useMemo(() => {
    const needle = customerText.trim().toLocaleLowerCase('ka');
    const selected = customers.find((c) => c.id === draft.customerId);
    const filter = selected && selected.name === customerText ? '' : needle;
    return customers
      .filter((c) => !filter || c.name.toLocaleLowerCase('ka').includes(filter) || c.taxId.includes(filter))
      .slice(0, 10)
      .map((c) => ({ id: c.id, label: c.name, detail: `ს/კ ${c.taxId}` }));
  }, [customers, customerText, draft.customerId]);

  const selectedCustomer = customers.find((c) => c.id === draft.customerId);
  const autoNumber = draft.number === null;
  const shownNumber = draft.number ?? (savedDoc ? savedDoc.number : data.nextNumber);

  /** Saves; `followUp` (PDF or print) runs once the saved invoice is on screen. */
  const save = async (status: InvoiceInput['status'], followUp?: FollowUpAction, confirmed = false) => {
    if (issued && dirty && !editConfirmed && !confirmed) {
      setPendingSave({ status, followUp });
      return;
    }
    setBanner(null);
    setServerLineErrors({});
    const localErrors: FieldErrors = {};
    if (!draft.date) localErrors.date = 'თარიღი სავალდებულოა';
    // A typo in a date field leaves the previous date in the draft: never save that one silently.
    if (invalidDates.date) localErrors.date = DATE_FORMAT_ERROR;
    if (invalidDates.dueDate) localErrors.dueDate = DATE_FORMAT_ERROR;
    if (status === 'SENT' && !draft.customerId) localErrors.customerId = 'აირჩიე მყიდველი სიიდან ან დაამატე ახალი';
    if (status === 'SENT' && evaluation.inputs.length === 0) localErrors.items = 'დაამატე ერთი პოზიცია მაინც';
    if (draft.number !== null && draft.number.trim() === '') localErrors.number = 'ნომერი ცარიელია';
    if (Object.keys(localErrors).length > 0 || hasErrors(evaluation)) {
      setFieldErrors(localErrors);
      setBanner({ kind: 'error', text: 'გაასწორე მონიშნული ველები.' });
      return;
    }

    setSaving(status);
    try {
      const input = toInput(draft, status, evaluation);
      // A quote has "valid until" where an invoice has status and due date.
      const { status: _status, dueDate, ...common } = input;
      const body: InvoiceInput | QuoteInput = isQuote ? { ...common, validUntil: dueDate } : input;
      const saved = savedDoc
        ? await api.put<InvoiceDto | QuoteDto>(`/${basePath}/${savedDoc.id}`, body)
        : await api.post<InvoiceDto | QuoteDto>(`/companies/${company.id}/${basePath}`, body);
      setFieldErrors({});
      const message = onSaved(saved, status, followUp);
      // Saving the document already on screen does not remount the form: show the confirmation here.
      if (savedDoc && savedDoc.id === saved.id && !followUp) setBanner({ kind: 'success', text: message });
    } catch (e) {
      const field = e instanceof ApiError ? e.field : undefined;
      const match = field ? /^items\.(\d+)\.(\w+)$/.exec(field) : null;
      if (match) {
        const index = draftLineIndex(evaluation, Number(match[1]));
        if (index !== undefined) setServerLineErrors({ [index]: { [match[2]!]: errorMessage(e) } });
      } else if (field && ['number', 'date', 'dueDate', 'validUntil', 'customerId', 'bankAccountId', 'items'].includes(field)) {
        setFieldErrors({ [field === 'validUntil' ? 'dueDate' : field]: errorMessage(e) });
      }
      setBanner({ kind: 'error', text: errorMessage(e) });
    } finally {
      setSaving(null);
    }
  };

  // ---------- PDF and printing ----------

  const dirty = JSON.stringify(draft) !== JSON.stringify(data.draft);
  useUnsavedChangesGuard(dirty && saving === null);

  const runDocumentAction = async (action: FollowUpAction, documentId: number) => {
    if (action === 'email') {
      setEmailOpen(true);
      return;
    }
    setDocumentBusy(action);
    try {
      if (action === 'pdf') {
        const name = await downloadPdf(`/${basePath}/${documentId}`);
        setBanner({ kind: 'success', text: `PDF ჩამოიტვირთა: ${name}` });
      } else if (action === 'print') {
        await printDocument(`/${basePath}/${documentId}`);
      } else {
        const created = await api.post<InvoiceDto>(`/quotes/${documentId}/convert`, {});
        navigate(`/invoices/${created.id}/edit`, { state: { saved: `ინვოისი შეიქმნა წინადადებიდან: № ${created.number}` } });
      }
    } catch (e) {
      setBanner({ kind: 'error', text: errorMessage(e) });
    } finally {
      setDocumentBusy(null);
    }
  };

  // The document always shows what is on screen: unsaved changes are saved first.
  const documentAction = (action: FollowUpAction) => {
    if (savedDoc && !dirty) {
      void runDocumentAction(action, savedDoc.id);
      return;
    }
    void save(invoice?.status === 'DRAFT' ? 'DRAFT' : 'SENT', action);
  };

  // A follow-up requested before saving runs once the saved document has loaded.
  const handledFollowUp = useRef<number | null>(null);
  useEffect(() => {
    if (!followUp || !savedDoc || handledFollowUp.current === followUp.token) return;
    handledFollowUp.current = followUp.token;
    onFollowUpDone();
    void runDocumentAction(followUp.action, savedDoc.id);
    // runDocumentAction only uses setters and the id passed in.
  }, [followUp, savedDoc, onFollowUpDone]);

  const createAct = async () => {
    if (!invoice) return;
    // The act quotes the saved invoice, and an invoice with an act can no longer be changed:
    // unsaved edits would be lost (or the user would be stuck between the two). Save first.
    if (dirty) {
      setBanner({ kind: 'error', text: 'ინვოისზე შეუნახავი ცვლილებებია. ჯერ შეინახე, შემდეგ შექმენი აქტი.' });
      return;
    }
    setDocumentBusy('pdf');
    try {
      const act = await api.post<ActDto>(`/invoices/${invoice.id}/act`, {});
      navigate(`/acts/${act.id}`, { state: { saved: `აქტი შეიქმნა: № ${act.number}` } });
    } catch (e) {
      setBanner({ kind: 'error', text: errorMessage(e) });
    } finally {
      setDocumentBusy(null);
    }
  };

  const title = isQuote
    ? quote
      ? `კომერციული წინადადება № ${quote.number}`
      : 'ახალი კომერციული წინადადება'
    : invoice
      ? `ინვოისი № ${invoice.number}`
      : 'ახალი ინვოისი';
  const subtitle = isQuote
    ? quote
      ? quote.expired
        ? 'ვადაგასული წინადადება'
        : 'შენახული წინადადება'
      : 'ნომერი და თარიღი ავტომატურად ივსება'
    : invoice
      ? invoice.status === 'DRAFT'
        ? 'მონახაზი'
        : 'შენახული ინვოისი'
      : 'ნომერი და თარიღი ავტომატურად ივსება';

  return (
    <Page
      title={title}
      subtitle={subtitle}
      actions={
        <>
          {/* Only a draft is saved as a draft: on an issued invoice this would quietly take it back out of
              the reports and reminders. Returning one to draft is a separate action in the list. */}
          {!isQuote && !issued && (
            <Button variant="secondary" disabled={busy} onClick={() => void save('DRAFT')}>
              {saving === 'DRAFT' ? 'ინახება…' : 'მონახაზად შენახვა'}
            </Button>
          )}
          {isQuote && !quote?.invoice && (
            <Button variant="secondary" disabled={busy} onClick={() => documentAction('convert')}>
              ინვოისად გადაქცევა
            </Button>
          )}
          <Button disabled={busy || lockedByAct} onClick={() => void save('SENT')}>
            {saving === 'SENT' ? 'ინახება…' : 'შენახვა'}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => documentAction('pdf')}>
            {documentBusy === 'pdf' ? 'იქმნება…' : 'PDF'}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => documentAction('print')}>
            ბეჭდვა
          </Button>
          {!isQuote && (
            <Button variant="secondary" disabled={busy} onClick={() => documentAction('email')}>
              მეილით გაგზავნა
            </Button>
          )}
        </>
      }
    >
      {banner && (
        <p className={banner.kind === 'error' ? 'banner banner--error' : 'banner banner--success'} role={banner.kind === 'error' ? 'alert' : 'status'}>
          {banner.text}
        </p>
      )}
      {lockedByAct && invoice?.act ? (
        <p className="notice">
          ამ ინვოისზე შექმნილია აქტი <Link to={`/acts/${invoice.act.id}`}>№ {invoice.act.number}</Link>, რომელიც ინვოისის მონაცემებს
          იმეორებს. ინვოისის შესაცვლელად ჯერ აქტი წაშალე, შემდეგ კი თავიდან შექმენი.
        </p>
      ) : (
        issued && (
          <p className="notice">
            ეს ინვოისი უკვე გამოწერილია ({DISPLAY_STATUS_LABEL[invoice.displayStatus].toLowerCase()}). ცვლილება შეცვლის დოკუმენტს,
            რომელიც მყიდველს შეიძლება უკვე ჰქონდეს.
          </p>
        )
      )}

      <div className="editor">
        <div className="editor__main">
          <Card>
            <div className="form-grid editor__header">
              <div className="field">
                <span className="field__label" id="number-label">
                  {isQuote ? 'წინადადების ნომერი' : 'ინვოისის ნომერი'} {!savedDoc && autoNumber && <span className="badge-auto">ავტო</span>}
                </span>
                {/* A saved document keeps its number read-only until "შეცვლა" is pressed. */}
                {editingNumber || (!savedDoc && !autoNumber) ? (
                  <>
                    <input
                      className={fieldErrors.number ? 'control control--invalid' : 'control'}
                      aria-labelledby="number-label"
                      value={draft.number ?? ''}
                      onChange={(event) => set({ number: event.target.value })}
                    />
                    <p className={fieldErrors.number ? 'field__message field__message--error' : 'field__message field__message--warning'}>
                      {fieldErrors.number ?? 'ხელით შეცვლილი ნომერი. დარწმუნდი, რომ არ მეორდება.'}
                    </p>
                    {!savedDoc && (
                      <button
                        type="button"
                        className="link-button link-button--small"
                        onClick={() => {
                          set({ number: null });
                          setEditingNumber(false);
                        }}
                      >
                        ავტომატურ ნომერზე დაბრუნება
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <div className="number-display">
                      <input className="control control--readonly" aria-labelledby="number-label" value={shownNumber} readOnly />
                      <button
                        type="button"
                        className="link-button link-button--small"
                        onClick={() => {
                          set({ number: shownNumber });
                          setEditingNumber(true);
                        }}
                      >
                        შეცვლა
                      </button>
                    </div>
                    <p className="field__message">{savedDoc ? 'შენახული ნომერი' : 'შემდეგი თავისუფალი ნომერი, მიენიჭება შენახვისას'}</p>
                  </>
                )}
              </div>
              <DateField
                label="თარიღი"
                badge={savedDoc ? undefined : 'ავტო'}
                value={draft.date}
                onChange={(date) => set({ date })}
                onInvalidChange={onDateInvalid}
                hint="დღევანდელი, შეცვლა შესაძლებელია"
                error={fieldErrors.date}
              />
              <DateField
                label={isQuote ? 'ძალაშია -მდე' : 'გადახდის ვადა'}
                value={draft.dueDate}
                optional
                onChange={(dueDate) => set({ dueDate })}
                onInvalidChange={onDueDateInvalid}
                hint="არასავალდებულო"
                error={fieldErrors.dueDate}
              />
              <Combobox
                label="მყიდველი"
                value={customerText}
                placeholder="სახელი ან ს/კ"
                options={customerOptions}
                emptyText="ვერ მოიძებნა"
                onInputChange={(text) => {
                  setCustomerText(text);
                  if (draft.customerId) set({ customerId: null });
                }}
                onSelect={(option) => {
                  setCustomerText(option.label);
                  set({ customerId: option.id });
                }}
                action={{ label: '+ ახალი მყიდველი', onSelect: () => setCustomerDialog(true) }}
                error={fieldErrors.customerId}
                hint={selectedCustomer ? `ს/კ ${selectedCustomer.taxId}${selectedCustomer.address ? `, ${selectedCustomer.address}` : ''}` : undefined}
              />
              <Select
                label="ვალუტა"
                value={draft.currency}
                options={CURRENCY_OPTIONS}
                onChange={(event) => set({ currency: event.target.value as InvoiceDraft['currency'] })}
              />
              <Select
                label="დღგ"
                value={draft.vatMode}
                options={VAT_OPTIONS}
                onChange={(event) => set({ vatMode: event.target.value as InvoiceDraft['vatMode'] })}
              />
              <Select
                label="ინვოისის ენა"
                value={draft.language}
                options={LANGUAGE_OPTIONS}
                hint="ცვლის ინვოისის დოკუმენტს, არა პროგრამას"
                onChange={(event) => set({ language: event.target.value as InvoiceDraft['language'] })}
              />
            </div>
          </Card>

          <Card title="პოზიციები">
            <LineItems
              items={draft.items}
              errors={lineErrors}
              lineTotals={evaluation.lineTotals}
              currency={draft.currency}
              vatMode={draft.vatMode}
              products={products}
              onChange={(items) => {
                set({ items });
                setServerLineErrors({});
                if (fieldErrors.items) setFieldErrors((current) => ({ ...current, items: undefined }));
              }}
            />
            {fieldErrors.items && <p className="field__message field__message--error">{fieldErrors.items}</p>}
          </Card>

          <Card title="პირობები და რეკვიზიტები">
            <div className="form-grid">
              <TermPicker
                label="გადახდის პირობა"
                templates={paymentTerms}
                value={draft.paymentTerms}
                onChange={(paymentTerms) => set({ paymentTerms })}
              />
              <TermPicker
                label="მიწოდების პირობა"
                templates={deliveryTerms}
                value={draft.deliveryTerms}
                onChange={(deliveryTerms) => set({ deliveryTerms })}
              />
              <Select
                label="საბანკო ანგარიში"
                value={draft.bankAccountId === null ? '' : String(draft.bankAccountId)}
                placeholder={accounts.length === 0 ? 'ანგარიში არ არის (დაამატე პარამეტრებში)' : 'არ ჩანდეს ინვოისზე'}
                options={accounts.map((account) => ({
                  value: String(account.id),
                  label: `${account.bankName} — ${formatIban(account.iban)} (${account.currency})`,
                }))}
                error={fieldErrors.bankAccountId}
                onChange={(event) => set({ bankAccountId: event.target.value === '' ? null : Number(event.target.value) })}
              />
              <TextAreaField label="შენიშვნა" value={draft.note} rows={2} onChange={(event) => set({ note: event.target.value })} />
            </div>
          </Card>
        </div>

        <aside className="editor__side" aria-label="ჯამი და გადახედვა">
          {invoice && invoice.status !== 'DRAFT' && (
            <Card title="სტატუსი">
              <div className="status-card">
                <StatusBadge status={invoice.displayStatus} />
                <div className="status-card__row">
                  <span className="muted">გადახდილი</span>
                  <b>{formatMoney(invoice.paid, invoice.currency)}</b>
                </div>
                <div className="status-card__row">
                  <span className="muted">დარჩენილი</span>
                  <b>{formatMoney(Math.max(0, invoice.displayStatus === 'PAID' ? 0 : invoice.total - invoice.paid), invoice.currency)}</b>
                </div>
                {invoice.sentAt && (
                  <div className="status-card__row">
                    <span className="muted">მეილით გაიგზავნა</span>
                    <b>{formatDateTime(invoice.sentAt)}</b>
                  </div>
                )}
                <Button variant="secondary" onClick={() => setPaymentsOpen(true)}>
                  {invoice.displayStatus === 'PAID' ? 'გადახდები' : 'გადახდის ჩანიშვნა'}
                </Button>
              </div>
            </Card>
          )}
          {invoice && invoice.status !== 'DRAFT' && (
            <Card title="დაკავშირებული დოკუმენტები">
              <div className="stack linked-docs">
                {invoice.quote && (
                  <p>
                    <span className="muted">წინადადება: </span>
                    <Link to={`/quotes/${invoice.quote.id}/edit`}>№ {invoice.quote.number}</Link>
                  </p>
                )}
                {invoice.act ? (
                  <p>
                    <span className="muted">მიღება-ჩაბარების აქტი: </span>
                    <Link to={`/acts/${invoice.act.id}`}>№ {invoice.act.number}</Link>
                  </p>
                ) : (
                  <Button variant="secondary" disabled={busy} onClick={() => void createAct()}>
                    მიღება-ჩაბარების აქტის შექმნა
                  </Button>
                )}
              </div>
            </Card>
          )}
          {invoice && invoice.status !== 'DRAFT' && (company.rsWaybillEnabled || company.rsTaxDocumentEnabled) && (
            <RsCard invoice={invoice} company={company} />
          )}
          {invoice && <EmailHistoryCard invoiceId={invoice.id} version={emailVersion} />}
          {quote?.invoice && (
            <Card title="ინვოისი">
              <p className="linked-docs">
                <span className="muted">ამ წინადადებიდან შეიქმნა: </span>
                <Link to={`/invoices/${quote.invoice.id}/edit`}>ინვოისი № {quote.invoice.number}</Link>
              </p>
            </Card>
          )}
          <TotalsCard
            totals={evaluation.totals}
            currency={draft.currency}
            vatMode={draft.vatMode}
            language={draft.language}
            discountType={draft.discountType}
            discount={draft.discount}
            discountError={evaluation.discountError}
            totalError={evaluation.totalError}
            onDiscountChange={(changes) => set(changes)}
          />
          <InvoicePreview
            company={company}
            draft={draft}
            evaluation={evaluation}
            number={shownNumber}
            customerName={selectedCustomer?.name ?? ''}
            documentUrl={savedDoc && !dirty ? `/api/${basePath}/${savedDoc.id}/document` : undefined}
            kind={data.kind}
          />
        </aside>
      </div>

      <CustomerFormDialog
        open={customerDialog}
        companyId={company.id}
        onClose={() => setCustomerDialog(false)}
        onSaved={(created) => {
          setCustomers((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name, 'ka')));
          setCustomerText(created.name);
          set({ customerId: created.id });
          setCustomerDialog(false);
        }}
      />
      <PaymentsDialog invoiceId={paymentsOpen && invoice ? invoice.id : null} onClose={() => setPaymentsOpen(false)} onChanged={onInvoiceChanged} />
      <SendEmailDialog
        invoiceId={emailOpen && invoice ? invoice.id : null}
        kind="INVOICE"
        onClose={() => {
          setEmailOpen(false);
          // A failed attempt is in the history too.
          setEmailVersion((version) => version + 1);
        }}
        onSent={(sent, to) => {
          setEmailOpen(false);
          setEmailVersion((version) => version + 1);
          onInvoiceChanged(sent);
          setBanner({ kind: 'success', text: `ინვოისი გაიგზავნა: ${to}` });
        }}
      />
      <ConfirmDialog
        open={pendingSave !== null}
        title="შევინახო ცვლილებები?"
        message="ეს ინვოისი უკვე გამოწერილია. მყიდველს შეიძლება ძველი ვერსია ჰქონდეს; შეცვლის შემდეგ ახალი PDF გაუგზავნე."
        confirmLabel="შენახვა"
        onConfirm={() => {
          const pending = pendingSave;
          setPendingSave(null);
          setEditConfirmed(true);
          if (pending) void save(pending.status, pending.followUp, true);
        }}
        onCancel={() => setPendingSave(null)}
      />
    </Page>
  );
}

/** Template dropdown that fills an editable text box. */
function TermPicker({
  label,
  templates,
  value,
  onChange,
}: {
  label: string;
  templates: { id: number; title: string; text: string }[];
  value: string;
  onChange: (text: string) => void;
}) {
  const [chosen, setChosen] = useState(() => String(templates.find((t) => t.text === value)?.id ?? ''));
  return (
    <div className="stack term-picker">
      <Select
        label={label}
        value={chosen}
        placeholder={templates.length === 0 ? 'შაბლონი არ არის (დაამატე პარამეტრებში)' : 'შაბლონის არჩევა'}
        options={templates.map((t) => ({ value: String(t.id), label: t.title }))}
        onChange={(event) => {
          setChosen(event.target.value);
          const template = templates.find((t) => String(t.id) === event.target.value);
          if (template) onChange(template.text);
        }}
      />
      <TextAreaField
        label={`${label}: ტექსტი`}
        value={value}
        rows={2}
        onChange={(event) => onChange(event.target.value)}
        hint="შეგიძლია შეცვალო"
      />
    </div>
  );
}
