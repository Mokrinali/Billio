import { type CustomerDto } from '@billio/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { Checkbox } from '../../components/Checkbox.tsx';
import { Table, type TableColumn } from '../../components/Table.tsx';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { RequireCompany } from '../../layout/RequireCompany.tsx';
import { CustomerFormDialog } from './CustomerFormDialog.tsx';
import './customers.css';

export function CustomersPage() {
  return (
    <RequireCompany title="მყიდველები">
      {(companyId) => <CustomerList key={companyId} companyId={companyId} />}
    </RequireCompany>
  );
}

function CustomerList({ companyId }: { companyId: number }) {
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [customers, setCustomers] = useState<CustomerDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerDto | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Search on the server, a moment after typing stops.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () => {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        if (showArchived) params.set('archived', '1');
        api
          .get<CustomerDto[]>(`/companies/${companyId}/customers?${params}`)
          .then((list) => {
            if (!cancelled) {
              setCustomers(list);
              setError(null);
            }
          })
          .catch((e) => !cancelled && setError(errorMessage(e)));
      },
      query ? 250 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [companyId, query, showArchived, reloadKey]);

  const openNew = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: TableColumn<CustomerDto>[] = [
    {
      key: 'name',
      header: 'დასახელება',
      render: (customer) => (
        <span className="customer-name">
          <Link to={`/customers/${customer.id}`}>{customer.name}</Link>
          {customer.archived && <span className="pill pill--muted">დაარქივებული</span>}
        </span>
      ),
    },
    { key: 'taxId', header: 'ს/კ', width: '130px', render: (customer) => customer.taxId },
    { key: 'address', header: 'მისამართი', render: (customer) => customer.address || <span className="muted">—</span> },
    { key: 'invoices', header: 'ინვოისები', width: '100px', align: 'right', render: (customer) => customer.invoiceCount },
    {
      key: 'actions',
      header: '',
      width: '130px',
      render: (customer) => (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setEditing(customer);
            setDialogOpen(true);
          }}
        >
          რედაქტირება
        </button>
      ),
    },
  ];

  const hasSearch = query.trim() !== '';
  const empty =
    customers?.length === 0 ? (
      hasSearch ? (
        <EmptyState title={`„${query.trim()}“ ვერ მოიძებნა`} text="სცადე სახელის ან კოდის ნაწილი." />
      ) : showArchived ? (
        <EmptyState title="დაარქივებული მყიდველები არ არის" />
      ) : (
        <div className="empty-state">
          <p className="empty-state__title">მყიდველები ჯერ არ არის</p>
          <p className="empty-state__text">დაამატე მყიდველი ერთხელ და ინვოისში სიიდან აირჩევ.</p>
          <Button onClick={openNew}>+ მყიდველის დამატება</Button>
        </div>
      )
    ) : null;

  return (
    <Page
      title="მყიდველები"
      subtitle="ერთხელ შეგყავს, მერე ინვოისში სიიდან ირჩევ"
      actions={<Button onClick={openNew}>+ მყიდველის დამატება</Button>}
    >
      <Card padded={false}>
        <div className="list-toolbar">
          <label className="list-toolbar__search">
            <span className="visually-hidden">ძებნა</span>
            <input
              type="search"
              className="control"
              placeholder="ძებნა: სახელი ან ს/კ"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <Checkbox
            label="დაარქივებულები"
            checked={showArchived}
            onChange={(event) => setShowArchived(event.target.checked)}
          />
        </div>
        {error && <p className="field__message field__message--error list-error">{error}</p>}
        {customers === null && !error ? (
          <p className="muted list-loading">იტვირთება…</p>
        ) : (
          customers && (
            <Table columns={columns} rows={customers} rowKey={(customer) => customer.id} empty={empty} minWidth={720} />
          )
        )}
      </Card>

      <CustomerFormDialog
        open={dialogOpen}
        companyId={companyId}
        customer={editing}
        onClose={() => setDialogOpen(false)}
        onSaved={() => {
          setDialogOpen(false);
          setReloadKey((key) => key + 1);
        }}
      />
    </Page>
  );
}
