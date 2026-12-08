import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '../components/Card.tsx';
import { useCompanies } from '../CompanyContext.tsx';
import { EmptyState, Page } from './Page.tsx';

/** Renders its children with the active company id, or a prompt to add a company first. */
export function RequireCompany({ title, children }: { title: string; children: (companyId: number) => ReactNode }) {
  const { activeCompanyId, loading, error } = useCompanies();

  if (loading) {
    return (
      <Page title={title}>
        <p className="muted">იტვირთება…</p>
      </Page>
    );
  }
  if (error) {
    return (
      <Page title={title}>
        <Card>
          <EmptyState title="მონაცემები ვერ ჩაიტვირთა" text={error} />
        </Card>
      </Page>
    );
  }
  if (activeCompanyId === null) {
    return (
      <Page title={title}>
        <Card>
          <div className="empty-state">
            <p className="empty-state__title">ჯერ დაამატე კომპანია</p>
            <p className="empty-state__text">
              მყიდველები და ინვოისები კომპანიას ეკუთვნის. თუ ადრე Billio-ს ძველი ვერსიით მუშაობდი, ჯერ იქიდან გადმოიტანე ყველაფერი:
              გადმოტანა ამ პროგრამის მონაცემებს ცვლის.
            </p>
            {/* Both lead to the settings page, where the old-Billio card comes first and searches at once. */}
            <div className="button-row">
              <Link to="/settings" className="button button--primary">
                ძველი Billio-დან გადმოტანა
              </Link>
              <Link to="/settings" className="button button--secondary">
                კომპანიის დამატება
              </Link>
            </div>
          </div>
        </Card>
      </Page>
    );
  }
  return <>{children(activeCompanyId)}</>;
}
