import type { CompanyListItem } from '@billio/shared';
import { useState } from 'react';
import { errorMessage, api } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { useCompanies } from '../../CompanyContext.tsx';

export function CompaniesCard() {
  const { companies, activeCompanyId, switchTo, refresh } = useCompanies();
  const [toDelete, setToDelete] = useState<CompanyListItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    if (!toDelete) return;
    setBusy(true);
    setError(null);
    try {
      await api.delete(`/companies/${toDelete.id}`);
      setToDelete(null);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const activate = async (id: number) => {
    setError(null);
    try {
      await switchTo(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Card title="კომპანიები">
      <ul className="company-list">
        {companies.map((company) => (
          <li key={company.id} className="company-list__item">
            <span className="company-list__name">{company.name}</span>
            <span className="company-list__actions">
              {company.id === activeCompanyId ? (
                <span className="pill pill--primary">აქტიური</span>
              ) : (
                <Button variant="secondary" onClick={() => void activate(company.id)}>
                  გადართვა
                </Button>
              )}
              <Button variant="secondary" onClick={() => setToDelete(company)}>
                წაშლა
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {error && !toDelete && <p className="field__message field__message--error">{error}</p>}
      <ConfirmDialog
        open={toDelete !== null}
        title={`წაიშალოს „${toDelete?.name ?? ''}“?`}
        message="კომპანიასთან ერთად წაიშლება მისი მყიდველები, პროდუქტები, პირობების და მეილის შაბლონები, ლოგო, რეკვიზიტები, საბანკო ანგარიშები და ნუმერაცია. ეს ვერ გაუქმდება. სანამ წაშლი, სასურველია ასლი შექმნა: პარამეტრები → სარეზერვო ასლი."
        confirmLabel="წაშლა"
        danger
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => {
          setToDelete(null);
          setError(null);
        }}
      />
    </Card>
  );
}
