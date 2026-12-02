import type { AppSettingsDto, CompanyListItem } from '@billio/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, errorMessage } from './api.ts';

interface CompanyContextValue {
  companies: CompanyListItem[];
  activeCompanyId: number | null;
  activeCompany: CompanyListItem | null;
  loading: boolean;
  error: string | null;
  /** The last automatic backup failed: shown on every page until one succeeds. */
  backupWarning: string | null;
  switchTo: (companyId: number) => Promise<void>;
  refresh: () => Promise<void>;
  /** Re-reads only the backup warning (e.g. after the backup folder was changed). */
  refreshBackupWarning: () => Promise<void>;
}

const CompanyContext = createContext<CompanyContextValue | null>(null);

export function CompanyProvider({ children }: { children: ReactNode }) {
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [backupWarning, setBackupWarning] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [list, settings] = await Promise.all([
        api.get<CompanyListItem[]>('/companies'),
        api.get<AppSettingsDto>('/settings'),
      ]);
      setCompanies(list);
      setActiveCompanyId(settings.activeCompanyId);
      setBackupWarning(settings.backupWarning);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
      // Changes on every failure, so the retry below is scheduled again even if the message is the same.
      setFailures((count) => count + 1);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The automatic backup runs on the server every hour, and the page may stay open for days:
  // look again now and then, so a failure (or its fix) shows without a reload.
  const refreshBackupWarning = useCallback(async () => {
    try {
      setBackupWarning((await api.get<AppSettingsDto>('/settings')).backupWarning);
    } catch {
      // Not reachable right now: the next look will tell.
    }
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => void refreshBackupWarning(), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [refreshBackupWarning]);

  // The page may open a moment before the server is up, or the server may restart: keep trying,
  // so the app comes back by itself instead of waiting for a manual reload.
  useEffect(() => {
    if (failures === 0) return;
    const timer = window.setTimeout(() => void refresh(), 3000);
    return () => window.clearTimeout(timer);
  }, [failures, refresh]);

  const switchTo = useCallback(async (companyId: number) => {
    const settings = await api.put<AppSettingsDto>('/settings/active-company', { companyId });
    setActiveCompanyId(settings.activeCompanyId);
    setBackupWarning(settings.backupWarning);
  }, []);

  const value = useMemo<CompanyContextValue>(
    () => ({
      companies,
      activeCompanyId,
      activeCompany: companies.find((company) => company.id === activeCompanyId) ?? null,
      loading,
      error,
      backupWarning,
      switchTo,
      refresh,
      refreshBackupWarning,
    }),
    [companies, activeCompanyId, loading, error, backupWarning, switchTo, refresh, refreshBackupWarning],
  );

  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

export function useCompanies(): CompanyContextValue {
  const value = useContext(CompanyContext);
  if (!value) throw new Error('useCompanies must be used inside CompanyProvider');
  return value;
}
