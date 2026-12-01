import type { AppSettingsDto, CompanyListItem } from '@billio/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, errorMessage } from './api.ts';

interface CompanyContextValue {
  companies: CompanyListItem[];
  activeCompanyId: number | null;
  activeCompany: CompanyListItem | null;
  loading: boolean;
  error: string | null;
  switchTo: (companyId: number) => Promise<void>;
  refresh: () => Promise<void>;
}

const CompanyContext = createContext<CompanyContextValue | null>(null);

export function CompanyProvider({ children }: { children: ReactNode }) {
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [list, settings] = await Promise.all([
        api.get<CompanyListItem[]>('/companies'),
        api.get<AppSettingsDto>('/settings'),
      ]);
      setCompanies(list);
      setActiveCompanyId(settings.activeCompanyId);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const switchTo = useCallback(async (companyId: number) => {
    const settings = await api.put<AppSettingsDto>('/settings/active-company', { companyId });
    setActiveCompanyId(settings.activeCompanyId);
  }, []);

  const value = useMemo<CompanyContextValue>(
    () => ({
      companies,
      activeCompanyId,
      activeCompany: companies.find((company) => company.id === activeCompanyId) ?? null,
      loading,
      error,
      switchTo,
      refresh,
    }),
    [companies, activeCompanyId, loading, error, switchTo, refresh],
  );

  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

export function useCompanies(): CompanyContextValue {
  const value = useContext(CompanyContext);
  if (!value) throw new Error('useCompanies must be used inside CompanyProvider');
  return value;
}
