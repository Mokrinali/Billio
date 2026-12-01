import { Card } from '../components/Card.tsx';
import { EmptyState, Page } from '../layout/Page.tsx';

export function NewInvoicePage() {
  return (
    <Page title="ახალი ინვოისი">
      <Card>
        <EmptyState title="ინვოისის ფორმა ჯერ არ არის" text="აქ იქნება ახალი ინვოისის შესავსები ფორმა." />
      </Card>
    </Page>
  );
}
