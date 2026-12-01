import { Card } from '../components/Card.tsx';
import { EmptyState, Page } from '../layout/Page.tsx';

export function InvoicesPage() {
  return (
    <Page title="ინვოისები">
      <Card>
        <EmptyState title="ინვოისები ჯერ არ არის" text="აქ გამოჩნდება ყველა გამოწერილი ინვოისი." />
      </Card>
    </Page>
  );
}
