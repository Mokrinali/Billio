import { formatMoney, isoToDisplay, type CustomerDto, type InvoiceListItem } from '@billio/shared';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { Table, type TableColumn } from '../../components/Table.tsx';
import '../invoices/invoices.css';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { useLeaveOnCompanySwitch } from '../../useLeaveOnCompanySwitch.ts';
import { CustomerFormDialog } from './CustomerFormDialog.tsx';
import './customers.css';

export function CustomerPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [customer, setCustomer] = useState<CustomerDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState<'delete' | 'archive' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useLeaveOnCompanySwitch('/customers');

  useEffect(() => {
    let cancelled = false;
    setCustomer(null);
    setLoadError(null);
    api
      .get<CustomerDto>(`/customers/${id}`)
      .then((loaded) => !cancelled && setCustomer(loaded))
      .catch((e) => !cancelled && setLoadError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loadError) {
    return (
      <Page title="მყიდველი">
        <Link to="/customers" className="back-link">
          ← მყიდველები
        </Link>
        <Card>
          <EmptyState title="მყიდველი ვერ ჩაიტვირთა" text={loadError} />
        </Card>
      </Page>
    );
  }
  if (!customer) {
    return (
      <Page title="მყიდველი">
        <p className="muted">იტვირთება…</p>
      </Page>
    );
  }

  const setArchived = async (archived: boolean) => {
    setBusy(true);
    setActionError(null);
    try {
      setCustomer(await api.patch<CustomerDto>(`/customers/${customer.id}`, { archived }));
      setConfirm(null);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await api.delete(`/customers/${customer.id}`);
      navigate('/customers');
    } catch (e) {
      setActionError(errorMessage(e));
      setBusy(false);
    }
  };

  const canDelete = customer.invoiceCount === 0;

  return (
    <Page
      title={customer.name}
      subtitle={customer.archived ? 'დაარქივებული მყიდველი' : `ს/კ ${customer.taxId}`}
      actions={
        <>
          <Button variant="secondary" onClick={() => setEditOpen(true)}>
            რედაქტირება
          </Button>
          {customer.archived ? (
            <Button variant="secondary" disabled={busy} onClick={() => void setArchived(false)}>
              არქივიდან დაბრუნება
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setConfirm('archive')}>
              დაარქივება
            </Button>
          )}
          {canDelete && (
            <Button variant="danger" onClick={() => setConfirm('delete')}>
              წაშლა
            </Button>
          )}
        </>
      }
    >
      <Link to="/customers" className="back-link">
        ← მყიდველები
      </Link>
      {actionError && !confirm && <p className="field__message field__message--error">{actionError}</p>}

      <Card title="რეკვიზიტები">
        <dl className="details">
          <Detail label="სახელი" value={customer.name} />
          <Detail label="საიდენტიფიკაციო კოდი" value={customer.taxId} />
          <Detail label="მისამართი" value={customer.address} />
          <Detail label="ტელეფონი" value={customer.phone} />
          <Detail label="ელფოსტა" value={customer.email} />
          <Detail label="საკონტაქტო პირი" value={customer.contactPerson} />
          <Detail label="შენიშვნა" value={customer.note} wide />
        </dl>
      </Card>

      <CustomerInvoices companyId={customer.companyId} customerId={customer.id} />

      {!canDelete && (
        <p className="muted">
          მყიდველს აქვს ინვოისები, ამიტომ ვერ წაიშლება. თუ აღარ გჭირდება, დააარქივე: სიიდან გაქრება, ძველი ინვოისები კი უცვლელი
          დარჩება.
        </p>
      )}

      <CustomerFormDialog
        open={editOpen}
        companyId={customer.companyId}
        customer={customer}
        onClose={() => setEditOpen(false)}
        onSaved={(saved) => {
          setCustomer(saved);
          setEditOpen(false);
        }}
      />
      <ConfirmDialog
        open={confirm === 'archive'}
        title={`დაარქივდეს „${customer.name}“?`}
        message="მყიდველი გაქრება სიიდან და ახალ ინვოისში ვეღარ აირჩევ. ძველი ინვოისები უცვლელი დარჩება. მოგვიანებით შეგიძლია არქივიდან დააბრუნო."
        confirmLabel="დაარქივება"
        busy={busy}
        error={actionError}
        onConfirm={() => void setArchived(true)}
        onCancel={() => {
          setConfirm(null);
          setActionError(null);
        }}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        title={`წაიშალოს „${customer.name}“?`}
        message="მყიდველი სამუდამოდ წაიშლება."
        confirmLabel="წაშლა"
        danger
        busy={busy}
        error={actionError}
        onConfirm={() => void remove()}
        onCancel={() => {
          setConfirm(null);
          setActionError(null);
        }}
      />
    </Page>
  );
}

function CustomerInvoices({ companyId, customerId }: { companyId: number; customerId: number }) {
  const [invoices, setInvoices] = useState<InvoiceListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<InvoiceListItem[]>(`/companies/${companyId}/invoices?customerId=${customerId}`)
      .then(setInvoices)
      .catch((e) => setError(errorMessage(e)));
  }, [companyId, customerId]);

  const columns: TableColumn<InvoiceListItem>[] = [
    {
      key: 'number',
      header: '№',
      width: '150px',
      render: (invoice) => (
        <Link to={`/invoices/${invoice.id}/edit`} className="invoice-number">
          {invoice.number}
        </Link>
      ),
    },
    { key: 'date', header: 'თარიღი', width: '110px', render: (invoice) => isoToDisplay(invoice.date) },
    { key: 'total', header: 'თანხა', align: 'right', render: (invoice) => <b>{formatMoney(invoice.total, invoice.currency)}</b> },
    {
      key: 'remaining',
      header: 'დარჩენილი',
      align: 'right',
      render: (invoice) => (invoice.remaining > 0 ? formatMoney(invoice.remaining, invoice.currency) : <span className="muted">—</span>),
    },
    { key: 'status', header: 'სტატუსი', width: '170px', render: (invoice) => <StatusBadge status={invoice.displayStatus} /> },
  ];

  return (
    <Card title="ინვოისები" padded={false}>
      {error && <p className="field__message field__message--error list-error">{error}</p>}
      {invoices === null && !error && <p className="muted list-loading">იტვირთება…</p>}
      {invoices && (
        <Table
          columns={columns}
          rows={invoices}
          rowKey={(invoice) => invoice.id}
          minWidth={560}
          empty={<EmptyState title="ამ მყიდველს ინვოისები ჯერ არ აქვს" />}
        />
      )}
    </Card>
  );
}

function Detail({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'details__item details__item--wide' : 'details__item'}>
      <dt>{label}</dt>
      <dd>{value || <span className="muted">—</span>}</dd>
    </div>
  );
}
