import { taxIdError, type CustomerDto, type CustomerInput, type DuplicateTaxIdBody } from '@billio/shared';
import { useState } from 'react';
import { api, ApiError, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/Field.tsx';
import { TextAreaField } from '../../components/TextAreaField.tsx';

const EMPTY: CustomerInput = { name: '', taxId: '', address: '', phone: '', email: '', contactPerson: '', note: '' };

type Errors = Partial<Record<keyof CustomerInput | 'form', string>>;

interface CustomerFormDialogProps {
  open: boolean;
  companyId: number;
  /** Customer to edit; without it the dialog adds a new customer. */
  customer?: CustomerDto | null;
  onClose: () => void;
  onSaved: (customer: CustomerDto) => void;
}

/** Add or edit a customer. Reused wherever a customer can be created (e.g. from a new invoice). */
export function CustomerFormDialog({ open, companyId, customer, onClose, onSaved }: CustomerFormDialogProps) {
  const [values, setValues] = useState<CustomerInput>(customer ? pick(customer) : EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [duplicate, setDuplicate] = useState<DuplicateTaxIdBody['duplicate'] | null>(null);
  const [busy, setBusy] = useState(false);

  // Reset the form while rendering (not in an effect) so the dialog never shows stale values.
  const [shownFor, setShownFor] = useState({ open, customer });
  if (shownFor.open !== open || shownFor.customer !== customer) {
    setShownFor({ open, customer });
    if (open) {
      setValues(customer ? pick(customer) : EMPTY);
      setErrors({});
      setDuplicate(null);
    }
  }

  const set = (key: keyof CustomerInput) => (event: { target: { value: string } }) => {
    const value = event.target.value;
    setValues((current) => ({ ...current, [key]: value }));
    if (key === 'taxId') setDuplicate(null);
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const checkTaxId = () => {
    const message = values.taxId.trim() === '' ? undefined : (taxIdError(values.taxId) ?? undefined);
    setErrors((current) => ({ ...current, taxId: message }));
  };

  const save = async (confirmDuplicate: boolean) => {
    const localErrors: Errors = {};
    if (!values.name.trim()) localErrors.name = 'სახელი სავალდებულოა';
    const taxMessage = taxIdError(values.taxId);
    if (taxMessage) localErrors.taxId = taxMessage;
    if (Object.keys(localErrors).length > 0) {
      setErrors(localErrors);
      return;
    }

    setBusy(true);
    setErrors({});
    try {
      const body = { ...values, ...(confirmDuplicate ? { confirmDuplicate: true } : {}) };
      const saved = customer
        ? await api.patch<CustomerDto>(`/customers/${customer.id}`, body)
        : await api.post<CustomerDto>(`/companies/${companyId}/customers`, body);
      onSaved(saved);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.body && 'duplicate' in e.body) {
        setDuplicate((e.body as unknown as DuplicateTaxIdBody).duplicate);
      } else {
        const field = e instanceof ApiError && e.field && e.field in EMPTY ? (e.field as keyof CustomerInput) : 'form';
        setErrors({ [field]: errorMessage(e) });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      busy={busy}
      wide
      title={customer ? 'მყიდველის რედაქტირება' : 'ახალი მყიდველი'}
      onSubmit={() => void save(false)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            გაუქმება
          </Button>
          {duplicate ? (
            <Button onClick={() => void save(true)} disabled={busy}>
              მაინც შენახვა
            </Button>
          ) : (
            <Button type="submit" disabled={busy}>
              შენახვა
            </Button>
          )}
        </>
      }
    >
      <div className="form-grid">
        <Field label="სახელი" value={values.name} onChange={set('name')} error={errors.name} autoFocus />
        <Field
          label="საიდენტიფიკაციო კოდი"
          value={values.taxId}
          onChange={set('taxId')}
          onBlur={checkTaxId}
          error={errors.taxId}
          hint="9 ციფრი (კომპანია) ან 11 ციფრი (ფიზიკური პირი)"
          inputMode="numeric"
          autoComplete="off"
        />
        <Field label="მისამართი" value={values.address} onChange={set('address')} error={errors.address} className="form-grid__wide" />
        <Field label="ტელეფონი" type="tel" value={values.phone} onChange={set('phone')} error={errors.phone} />
        <Field label="ელფოსტა" type="email" value={values.email} onChange={set('email')} error={errors.email} />
        <Field
          label="საკონტაქტო პირი"
          value={values.contactPerson}
          onChange={set('contactPerson')}
          error={errors.contactPerson}
          className="form-grid__wide"
        />
        <TextAreaField label="შენიშვნა" value={values.note} onChange={set('note')} error={errors.note} className="form-grid__wide" />
      </div>
      {duplicate && (
        <p className="notice" role="alert">
          ამ კოდით უკვე არის მყიდველი: <b>{duplicate.name}</b>
          {duplicate.archived ? ' (დაარქივებული)' : ''}. თუ მაინც გინდა მეორე ჩანაწერი, დააჭირე „მაინც შენახვა“.
        </p>
      )}
      {errors.form && (
        <p className="field__message field__message--error" role="alert">
          {errors.form}
        </p>
      )}
    </Dialog>
  );
}

function pick(customer: CustomerDto): CustomerInput {
  const { name, taxId, address, phone, email, contactPerson, note } = customer;
  return { name, taxId, address, phone, email, contactPerson, note };
}
