import {
  EMAIL_LANGUAGE_LABEL,
  EMAIL_LANGUAGES,
  type EmailDraftDto,
  type EmailKind,
  type EmailLanguage,
  type InvoiceDto,
  type SendEmailInput,
} from '@billio/shared';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/Field.tsx';
import { Select } from '../../components/Select.tsx';
import { TextAreaField } from '../../components/TextAreaField.tsx';

interface SendEmailDialogProps {
  /** Invoice to send; null closes the dialog. */
  invoiceId: number | null;
  kind: EmailKind;
  onClose: () => void;
  /** Called after a successful send, with the invoice as it is now and the recipients. */
  onSent: (invoice: InvoiceDto, to: string) => void;
}

const LANGUAGE_OPTIONS = EMAIL_LANGUAGES.map((value) => ({ value, label: EMAIL_LANGUAGE_LABEL[value] }));

/** The email is prepared from the template; everything can be changed before sending. */
export function SendEmailDialog({ invoiceId, kind, onClose, onSent }: SendEmailDialogProps) {
  const [draft, setDraft] = useState<EmailDraftDto | null>(null);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState<{ to?: string; form?: string }>({});
  const [busy, setBusy] = useState<'loading' | 'sending' | null>(null);

  // The request the dialog is waiting for: an older, slower answer (another invoice, another
  // language) must not replace it.
  const latest = useRef(0);

  const load = async (id: number, language?: EmailLanguage, keepRecipient = false) => {
    const request = ++latest.current;
    setBusy('loading');
    setErrors({});
    try {
      const params = new URLSearchParams({ kind });
      if (language) params.set('language', language);
      const loaded = await api.get<EmailDraftDto>(`/invoices/${id}/email-draft?${params}`);
      if (request !== latest.current) return;
      setDraft(loaded);
      if (!keepRecipient) setTo(loaded.to);
      setSubject(loaded.subject);
      setBody(loaded.body);
    } catch (e) {
      if (request === latest.current) setErrors({ form: errorMessage(e) });
    } finally {
      if (request === latest.current) setBusy(null);
    }
  };

  useEffect(() => {
    if (invoiceId === null) return;
    setDraft(null);
    setTo('');
    void load(invoiceId);
    // load only uses setters and its arguments.
  }, [invoiceId, kind]);

  const send = async () => {
    if (invoiceId === null || !draft) return;
    if (to.trim() === '') {
      setErrors({ to: 'მიუთითე მიმღების მეილი' });
      return;
    }
    setBusy('sending');
    setErrors({});
    try {
      const input: SendEmailInput = { kind, to, subject, body };
      const invoice = await api.post<InvoiceDto>(`/invoices/${invoiceId}/email`, input);
      onSent(invoice, to.trim());
    } catch (e) {
      setErrors(e instanceof ApiError && e.field === 'to' ? { to: e.message } : { form: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const title = kind === 'REMINDER' ? 'გადახდის შეხსენება' : 'ინვოისის გაგზავნა მეილით';

  return (
    <Dialog
      open={invoiceId !== null}
      wide
      title={title}
      description="ტექსტი შაბლონიდან მომზადდა. გაგზავნამდე ყველაფრის შეცვლა შეიძლება."
      onClose={() => {
        if (busy !== 'sending') onClose();
      }}
      onSubmit={() => void send()}
      actions={
        <>
          <Button variant="secondary" disabled={busy === 'sending'} onClick={onClose}>
            გაუქმება
          </Button>
          <Button type="submit" disabled={busy !== null || !draft}>
            {busy === 'sending' ? 'იგზავნება…' : 'გაგზავნა'}
          </Button>
        </>
      }
    >
      {errors.form && (
        <p className="banner banner--error" role="alert">
          {errors.form}
        </p>
      )}
      {!draft && busy === 'loading' && <p className="muted">მზადდება…</p>}
      {draft && (
        <div className="stack email-form">
          <div className="form-grid">
            <Field
              label="მიმღები"
              type="text"
              inputMode="email"
              autoComplete="off"
              value={to}
              onChange={(event) => {
                setTo(event.target.value);
                if (errors.to) setErrors({});
              }}
              error={errors.to}
              hint={draft.to ? 'რამდენიმე მისამართი მძიმით' : 'მყიდველს მეილი არ აქვს მითითებული; ჩაწერე ხელით'}
            />
            <Select
              label="ტექსტის ენა"
              value={draft.language}
              options={LANGUAGE_OPTIONS}
              disabled={busy !== null}
              hint="ენის შეცვლა ტექსტს თავიდან შეავსებს"
              onChange={(event) => invoiceId !== null && void load(invoiceId, event.target.value as EmailLanguage, true)}
            />
          </div>
          <Field label="სათაური" value={subject} onChange={(event) => setSubject(event.target.value)} />
          <TextAreaField label="ტექსტი" value={body} rows={10} onChange={(event) => setBody(event.target.value)} />
          <p className="email-attachment">
            <span className="muted">მიმაგრებული ფაილი: </span>
            <a href={`/api/invoices/${invoiceId}/pdf?inline=1`} target="_blank" rel="noreferrer">
              {draft.attachmentName}
            </a>
          </p>
        </div>
      )}
    </Dialog>
  );
}
