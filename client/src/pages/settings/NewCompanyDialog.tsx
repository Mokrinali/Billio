import type { CompanyDto } from '@billio/shared';
import { useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/Field.tsx';
import { useCompanies } from '../../CompanyContext.tsx';

export function NewCompanyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { switchTo, refresh } = useCompanies();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setName('');
    setError(null);
    onClose();
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const company = await api.post<CompanyDto>('/companies', { name });
      // A new company is opened right away so its settings can be filled in.
      await switchTo(company.id);
      await refresh();
      close();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      busy={busy}
      title="ახალი კომპანია"
      description="დანარჩენ რეკვიზიტებს შექმნის შემდეგ შეავსებ."
      onSubmit={() => void create()}
      onClose={close}
      actions={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>
            გაუქმება
          </Button>
          <Button type="submit" disabled={busy}>
            შექმნა
          </Button>
        </>
      }
    >
      <Field
        label="კომპანიის სახელი"
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={error ?? undefined}
        placeholder="შპს …"
        autoFocus
      />
    </Dialog>
  );
}
