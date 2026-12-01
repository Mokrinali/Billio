// Developer-only page that shows every shared component. Reachable at /dev/components in dev mode.
import { formatDate, formatMoney } from '@billio/shared';
import { useState } from 'react';
import { Button } from '../components/Button.tsx';
import { Card } from '../components/Card.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { Field } from '../components/Field.tsx';
import { Select } from '../components/Select.tsx';
import { StatusBadge, type InvoiceStatus } from '../components/StatusBadge.tsx';
import { Table, type TableColumn } from '../components/Table.tsx';
import { Page } from '../layout/Page.tsx';

interface SampleRow {
  number: string;
  date: Date;
  customer: string;
  total: number;
  status: InvoiceStatus;
}

const SAMPLE_ROWS: SampleRow[] = [
  { number: '131', date: new Date(2026, 11, 10), customer: 'შპს ნიმუში 1', total: 720000, status: 'sent' },
  { number: '130', date: new Date(2026, 11, 5), customer: 'შპს ნიმუში 2', total: 345000, status: 'paid' },
  { number: '129', date: new Date(2026, 10, 18), customer: 'შპს ნიმუში 3', total: 200000, status: 'overdue' },
  { number: '128', date: new Date(2026, 10, 14), customer: 'შპს ნიმუში 4', total: 118000, status: 'draft' },
];

const COLUMNS: TableColumn<SampleRow>[] = [
  { key: 'number', header: '№', width: '70px', render: (row) => <b>{row.number}</b> },
  { key: 'date', header: 'თარიღი', width: '120px', render: (row) => formatDate(row.date) },
  { key: 'customer', header: 'მყიდველი', render: (row) => row.customer },
  {
    key: 'total',
    header: 'თანხა',
    align: 'right',
    width: '140px',
    render: (row) => <b>{formatMoney(row.total, 'GEL')}</b>,
  },
  { key: 'status', header: 'სტატუსი', width: '180px', render: (row) => <StatusBadge status={row.status} /> },
];

export function ComponentsPreviewPage() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [unit, setUnit] = useState('');

  return (
    <Page title="კომპონენტები" subtitle="საერთო კომპონენტების ნიმუში (მხოლოდ დეველოპერისთვის)">
      <Card title="ღილაკი">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
          <Button>შენახვა</Button>
          <Button variant="secondary">გაუქმება</Button>
          <Button variant="danger" onClick={() => setDialogOpen(true)}>
            წაშლა
          </Button>
          <Button disabled>არააქტიური</Button>
        </div>
      </Card>

      <Card title="ველი და ჩამოსაშლელი სია">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 'var(--space-4)',
          }}
        >
          <Field label="სახელი" placeholder="შპს ..." />
          <Field label="საიდენტიფიკაციო კოდი" defaultValue="12345" error="კოდი უნდა იყოს 9 ან 11 ციფრი" />
          <Field label="ტელეფონი" hint="მაგ. +995 555 12 34 56" />
          <Select
            label="ერთეული"
            placeholder="აირჩიე"
            value={unit}
            onChange={(event) => setUnit(event.target.value)}
            options={[
              { value: 'piece', label: 'ცალი' },
              { value: 'kg', label: 'კგ' },
              { value: 'hour', label: 'საათი' },
            ]}
          />
        </div>
      </Card>

      <Card title="სტატუსის ნიშნული">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
          <StatusBadge status="draft" />
          <StatusBadge status="sent" />
          <StatusBadge status="paid" />
          <StatusBadge status="overdue" />
        </div>
      </Card>

      <Card title="ცხრილი" padded={false}>
        <Table columns={COLUMNS} rows={SAMPLE_ROWS} rowKey={(row) => row.number} />
      </Card>

      <ConfirmDialog
        open={dialogOpen}
        title="წაიშალოს ჩანაწერი?"
        message="ეს მოქმედება ვერ გაუქმდება."
        confirmLabel="წაშლა"
        danger
        onConfirm={() => setDialogOpen(false)}
        onCancel={() => setDialogOpen(false)}
      />
    </Page>
  );
}
