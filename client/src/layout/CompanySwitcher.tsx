import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../api.ts';
import { useCompanies } from '../CompanyContext.tsx';
import { confirmLeavingUnsaved } from '../useUnsavedChangesGuard.ts';

/** Active company picker at the top of the menu. */
export function CompanySwitcher() {
  const { companies, activeCompanyId, loading, switchTo } = useCompanies();
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  if (loading) return null;

  if (companies.length === 0) {
    return (
      <Link to="/settings" className="company-switcher__add">
        + კომპანიის დამატება
      </Link>
    );
  }

  return (
    <div className="company-switcher">
      <label htmlFor={id} className="company-switcher__label">
        კომპანია
      </label>
      <select
        id={id}
        className="control control--select company-switcher__select"
        value={activeCompanyId ?? ''}
        onChange={async (event) => {
          // A new invoice is made for the active company: switching starts it over. Ask first.
          // (The select is controlled, so "stay" leaves the old company shown.)
          if (!confirmLeavingUnsaved()) return;
          setError(null);
          try {
            await switchTo(Number(event.target.value));
          } catch (e) {
            setError(errorMessage(e));
          }
        }}
      >
        {companies.map((company) => (
          <option key={company.id} value={company.id}>
            {company.name}
          </option>
        ))}
      </select>
      {error && <p className="field__message field__message--error">{error}</p>}
    </div>
  );
}
