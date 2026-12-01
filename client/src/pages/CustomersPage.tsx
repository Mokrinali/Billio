import { Card } from '../components/Card.tsx';
import { EmptyState, Page } from '../layout/Page.tsx';

export function CustomersPage() {
  return (
    <Page title="მყიდველები">
      <Card>
        <EmptyState title="მყიდველები ჯერ არ არის" text="აქ გამოჩნდება მყიდველების ბაზა." />
      </Card>
    </Page>
  );
}
