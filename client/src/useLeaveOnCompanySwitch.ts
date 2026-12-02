import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCompanies } from './CompanyContext.tsx';

/**
 * For pages that show one record of a company (a customer, an act): when the user switches to
 * another company, go to that company's list instead of showing the old record under the new name.
 */
export function useLeaveOnCompanySwitch(to: string): void {
  const { activeCompanyId } = useCompanies();
  const navigate = useNavigate();
  const shownFor = useRef(activeCompanyId);

  useEffect(() => {
    if (activeCompanyId === null) return;
    if (shownFor.current === null) {
      shownFor.current = activeCompanyId;
      return;
    }
    if (activeCompanyId !== shownFor.current) navigate(to, { replace: true });
  }, [activeCompanyId, navigate, to]);
}
