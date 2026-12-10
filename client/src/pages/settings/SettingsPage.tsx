import type { CompanyDto, CompanyPatch, ImageKind } from '@billio/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { useCompanies } from '../../CompanyContext.tsx';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { ActTemplateCard } from './ActTemplateCard.tsx';
import { BackupCard } from './BackupCard.tsx';
import { BankAccountsCard } from './BankAccountsCard.tsx';
import { CompaniesCard } from './CompaniesCard.tsx';
import { DefaultsCard } from './DefaultsCard.tsx';
import { EmailSettingsCard } from './EmailSettingsCard.tsx';
import { RsSettingsCard } from './RsSettingsCard.tsx';
import { EmailTemplatesCard } from './EmailTemplatesCard.tsx';
import { LogoCard } from './LogoCard.tsx';
import { NewCompanyDialog } from './NewCompanyDialog.tsx';
import { OldBillioCard } from './OldBillioCard.tsx';
import { NumberingCard } from './NumberingCard.tsx';
import { RequisitesCard } from './RequisitesCard.tsx';
import { SignatureCard } from './SignatureCard.tsx';
import { TemplateCard } from './TemplateCard.tsx';
import { TermTemplatesCard } from './TermTemplatesCard.tsx';
import './settings.css';

export function SettingsPage() {
  const { companies, activeCompanyId, activeCompany, loading, error } = useCompanies();
  const [newOpen, setNewOpen] = useState(false);

  if (loading) {
    return (
      <Page title="პარამეტრები">
        <p className="page-header__subtitle">იტვირთება…</p>
      </Page>
    );
  }

  if (error) {
    return (
      <Page title="პარამეტრები">
        <Card>
          <EmptyState title="მონაცემები ვერ ჩაიტვირთა" text={error} />
        </Card>
        {/* If the database itself is damaged, a backup (or the old Billio's data) is the way back: keep both reachable. */}
        <BackupCard />
        <OldBillioCard />
      </Page>
    );
  }

  const newCompanyButton = <Button onClick={() => setNewOpen(true)}>+ ახალი კომპანია</Button>;
  const dialog = <NewCompanyDialog open={newOpen} onClose={() => setNewOpen(false)} />;

  if (companies.length === 0 || activeCompanyId === null) {
    return (
      <Page title="პარამეტრები" subtitle="დასაწყებად დაამატე შენი კომპანია">
        {/* First: bringing the old Billio's data over is meant for before anything is added here. */}
        <OldBillioCard searchAtOnce />
        <Card>
          <div className="empty-state">
            <p className="empty-state__title">კომპანია ჯერ არ არის</p>
            <p className="empty-state__text">
              დაამატე კომპანია, რომლის სახელითაც გამოწერ ინვოისებს. მერე შეავსებ ლოგოს, რეკვიზიტებს და საბანკო ანგარიშებს.
            </p>
            {newCompanyButton}
          </div>
        </Card>
        {/* A new computer can bring everything back from a backup before adding anything. */}
        <BackupCard />
        {dialog}
      </Page>
    );
  }

  return (
    <Page
      title="პარამეტრები"
      subtitle={`${activeCompany?.name ?? ''}: ლოგო, რეკვიზიტები და ნუმერაცია. თითო ველი ცალკე ინახება.`}
      actions={newCompanyButton}
    >
      {/* key: switching company remounts everything, so no state leaks between companies */}
      <CompanySettings key={activeCompanyId} companyId={activeCompanyId} />
      <CompaniesCard />
      <BackupCard />
      <OldBillioCard />
      {dialog}
    </Page>
  );
}

function CompanySettings({ companyId }: { companyId: number }) {
  const { refresh } = useCompanies();
  const [company, setCompany] = useState<CompanyDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [termsVersion, setTermsVersion] = useState(0);

  useEffect(() => {
    api
      .get<CompanyDto>(`/companies/${companyId}`)
      .then(setCompany)
      .catch((e) => setLoadError(errorMessage(e)));
  }, [companyId]);

  const patch = useCallback(
    async (changes: CompanyPatch) => {
      const updated = await api.patch<CompanyDto>(`/companies/${companyId}`, changes);
      setCompany(updated);
      // The company list carries the name and whether RS is set up (the RS menu item).
      if (Object.keys(changes).some((key) => key === 'name' || key.startsWith('rs'))) await refresh();
    },
    [companyId, refresh],
  );

  const uploadImage = useCallback(
    async (kind: ImageKind, file: File) => {
      setCompany(await api.upload<CompanyDto>(`/companies/${companyId}/images/${kind}`, file));
    },
    [companyId],
  );

  const deleteImage = useCallback(
    async (kind: ImageKind) => {
      setCompany(await api.delete<CompanyDto>(`/companies/${companyId}/images/${kind}`));
    },
    [companyId],
  );

  if (loadError) {
    return (
      <Card>
        <EmptyState title="კომპანია ვერ ჩაიტვირთა" text={loadError} />
      </Card>
    );
  }
  if (!company) return <p className="page-header__subtitle">იტვირთება…</p>;

  return (
    <>
      <LogoCard company={company} onUpload={uploadImage} onDelete={deleteImage} />
      <RequisitesCard company={company} onPatch={patch} />
      <RsSettingsCard company={company} onPatch={patch} />
      <BankAccountsCard companyId={company.id} />
      <NumberingCard companyId={company.id} />
      <NumberingCard companyId={company.id} docType="QUOTE" />
      <NumberingCard companyId={company.id} docType="ACT" />
      <SignatureCard company={company} onPatch={patch} onUpload={uploadImage} onDelete={deleteImage} />
      <TemplateCard company={company} onPatch={patch} />
      <DefaultsCard key={termsVersion} company={company} onPatch={patch} />
      <ActTemplateCard company={company} onPatch={patch} />
      <EmailSettingsCard company={company} onPatch={patch} />
      <EmailTemplatesCard companyId={company.id} />
      <TermTemplatesCard
        companyId={company.id}
        onChanged={() => {
          // A deleted template may have been the default; reload both. A failed reload only means the
          // defaults card shows the old choice until the page is opened again.
          api
            .get<CompanyDto>(`/companies/${companyId}`)
            .then((loaded) => {
              setCompany(loaded);
              setTermsVersion((version) => version + 1);
            })
            .catch(() => setTermsVersion((version) => version + 1));
        }}
      />
    </>
  );
}
