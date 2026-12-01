import { Card } from '../components/Card.tsx';
import { EmptyState, Page } from '../layout/Page.tsx';

export function ProductsPage() {
  return (
    <Page title="პროდუქტები და სერვისები">
      <Card>
        <EmptyState title="პროდუქტები ჯერ არ არის" text="აქ გამოჩნდება პროდუქტების და სერვისების ბაზა." />
      </Card>
    </Page>
  );
}
