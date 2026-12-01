import { Card } from '../components/Card.tsx';
import { EmptyState, Page } from '../layout/Page.tsx';

export function SettingsPage() {
  return (
    <Page title="პარამეტრები">
      <Card>
        <EmptyState title="პარამეტრები ჯერ არ არის" text="აქ იქნება კომპანიის ლოგო, რეკვიზიტები და ნუმერაცია." />
      </Card>
    </Page>
  );
}
