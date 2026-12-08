import { CURRENCIES, formatIban, type BankAccountDto, type Currency } from '@billio/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, errorMessage } from '../../api.ts';
import { AutoSaveField } from '../../components/AutoSaveField.tsx';
import { AutoSaveSelect } from '../../components/AutoSaveSelect.tsx';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { Field } from '../../components/Field.tsx';
import { Select } from '../../components/Select.tsx';
import { CURRENCY_LABEL } from '../../labels.ts';

const currencyOptions = CURRENCIES.map((value) => ({ value, label: CURRENCY_LABEL[value] }));

const PAYMENT_LINK_HINT =
  'არასავალდებულო. ბანკის აპიდან გაზიარებული ანგარიშის ბმული (მაგ. TBC: ანგარიში → გაზიარება). ინვოისის QR მას გახსნის, თანხას მყიდველი თვითონ ჩაწერს.';

export function BankAccountsCard({ companyId }: { companyId: number }) {
  const [accounts, setAccounts] = useState<BankAccountDto[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const reload = useCallback(async () => {
    try {
      setAccounts(await api.get<BankAccountDto[]>(`/companies/${companyId}/bank-accounts`));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, [companyId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <Card title="საბანკო ანგარიშები">
      <div className="stack">
        {loadError && <p className="field__message field__message--error">{loadError}</p>}
        {accounts === null && !loadError && <p className="muted">იტვირთება…</p>}
        {accounts?.length === 0 && !adding && (
          <p className="muted">ანგარიში ჯერ არ არის. ინვოისზე რეკვიზიტების საჩვენებლად დაამატე ერთი მაინც.</p>
        )}
        {accounts?.map((account) => (
          <BankAccountRow key={account.id} account={account} onChanged={reload} />
        ))}
        {adding ? (
          <NewBankAccount
            companyId={companyId}
            onDone={async () => {
              setAdding(false);
              await reload();
            }}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <div>
            <Button variant="secondary" onClick={() => setAdding(true)}>
              + ანგარიშის დამატება
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function BankAccountRow({ account, onChanged }: { account: BankAccountDto; onChanged: () => Promise<void> }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patch = async (changes: Partial<BankAccountDto>) => {
    await api.patch(`/bank-accounts/${account.id}`, changes);
    await onChanged();
  };

  const makeDefault = async () => {
    setBusy(true);
    setError(null);
    try {
      await patch({ isDefault: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.delete(`/bank-accounts/${account.id}`);
      setConfirmOpen(false);
      await onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sub-card">
      <div className="sub-card__header">
        {account.isDefault ? (
          <span className="pill pill--primary">ძირითადი</span>
        ) : (
          <Button variant="secondary" disabled={busy} onClick={() => void makeDefault()}>
            ძირითადად მონიშვნა
          </Button>
        )}
        <Button variant="secondary" disabled={busy} onClick={() => setConfirmOpen(true)}>
          წაშლა
        </Button>
      </div>
      <div className="form-grid">
        <AutoSaveField label="ბანკი" value={account.bankName} onSave={(bankName) => patch({ bankName })} />
        <AutoSaveField label="ბანკის კოდი" value={account.bankCode} onSave={(bankCode) => patch({ bankCode })} />
        <AutoSaveField
          label="IBAN"
          value={formatIban(account.iban)}
          autoCapitalize="characters"
          spellCheck={false}
          onSave={(iban) => patch({ iban })}
        />
        <AutoSaveSelect
          label="ვალუტა"
          value={account.currency}
          options={currencyOptions}
          onSave={(currency) => patch({ currency: currency as Currency })}
        />
        <div className="form-grid__wide">
          <AutoSaveField
            label="გადახდის ბმული (QR)"
            value={account.paymentLink}
            spellCheck={false}
            placeholder="https://"
            hint={PAYMENT_LINK_HINT}
            onSave={(paymentLink) => patch({ paymentLink })}
          />
        </div>
      </div>
      {error && !confirmOpen && <p className="field__message field__message--error">{error}</p>}
      <ConfirmDialog
        open={confirmOpen}
        title="წაიშალოს ანგარიში?"
        message={`${account.bankName}, ${formatIban(account.iban)}`}
        confirmLabel="წაშლა"
        danger
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => {
          setConfirmOpen(false);
          setError(null);
        }}
      />
    </div>
  );
}

interface Draft {
  bankName: string;
  bankCode: string;
  iban: string;
  currency: Currency;
  paymentLink: string;
}

function NewBankAccount({
  companyId,
  onDone,
  onCancel,
}: {
  companyId: number;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>({ bankName: '', bankCode: '', iban: '', currency: 'GEL', paymentLink: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof Draft | 'form', string>>>({});
  const [busy, setBusy] = useState(false);

  const set = (key: keyof Draft) => (event: { target: { value: string } }) =>
    setDraft((current) => ({ ...current, [key]: event.target.value }));

  const save = async () => {
    setBusy(true);
    setErrors({});
    try {
      await api.post(`/companies/${companyId}/bank-accounts`, draft);
      await onDone();
    } catch (e) {
      const field = e instanceof ApiError && e.field && e.field in draft ? (e.field as keyof Draft) : 'form';
      setErrors({ [field]: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="sub-card"
      aria-label="ახალი ანგარიში"
      // The browser's own "fill in this field" bubble is not in Georgian; the server explains instead.
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="sub-card__title">ახალი ანგარიში</p>
      <div className="form-grid">
        <Field label="ბანკი" value={draft.bankName} onChange={set('bankName')} error={errors.bankName} required />
        <Field label="ბანკის კოდი" value={draft.bankCode} onChange={set('bankCode')} error={errors.bankCode} hint="მაგ. TBCBGE22" />
        <Field
          label="IBAN"
          value={draft.iban}
          onChange={set('iban')}
          error={errors.iban}
          autoCapitalize="characters"
          spellCheck={false}
          hint="მაგ. GE29 NB00 0000 0101 9049 17"
          required
        />
        <Select label="ვალუტა" value={draft.currency} onChange={set('currency')} options={currencyOptions} />
        <div className="form-grid__wide">
          <Field
            label="გადახდის ბმული (QR)"
            value={draft.paymentLink}
            onChange={set('paymentLink')}
            error={errors.paymentLink}
            spellCheck={false}
            placeholder="https://"
            hint={PAYMENT_LINK_HINT}
          />
        </div>
      </div>
      {errors.form && <p className="field__message field__message--error">{errors.form}</p>}
      <div className="button-row">
        <Button type="submit" disabled={busy}>
          შენახვა
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          გაუქმება
        </Button>
      </div>
    </form>
  );
}
