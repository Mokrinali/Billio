import {
  CURRENCIES,
  formatMoney,
  isoToDisplay,
  type InvoiceDto,
  type InvoiceListItem,
  type InvoiceSummary,
  type SummaryBucket,
} from '@billio/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../../api.ts';
import { ActionsMenu } from '../../components/ActionsMenu.tsx';
import { Card } from '../../components/Card.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { DateField } from '../../components/DateField.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { Table, type TableColumn, type TableSort } from '../../components/Table.tsx';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { RequireCompany } from '../../layout/RequireCompany.tsx';
import '../customers/customers.css';
import { downloadInvoicePdf, printInvoice } from './invoiceFiles.ts';
import { PaymentsDialog } from './PaymentsDialog.tsx';
import { RemindersCard } from './RemindersCard.tsx';
import './invoices.css';

export function InvoicesPage() {
  return (
    <RequireCompany title="ინვოისები">{(companyId) => <InvoiceArchive key={companyId} companyId={companyId} />}</RequireCompany>
  );
}

type StatusFilter = '' | 'DRAFT' | 'SENT' | 'PAID' | 'OVERDUE';
const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: '', label: 'ყველა' },
  { value: 'OVERDUE', label: 'ვადაგადაცილებული' },
  { value: 'SENT', label: 'გაგზავნილი' },
  { value: 'PAID', label: 'გადახდილი' },
  { value: 'DRAFT', label: 'მონახაზი' },
];

function bucketAmounts(bucket: SummaryBucket): string[] {
  const amounts = CURRENCIES.filter((currency) => bucket.totals[currency]).map((currency) => formatMoney(bucket.totals[currency]!, currency));
  return amounts.length > 0 ? amounts : [formatMoney(0, 'GEL')];
}

function SummaryCard({ title, bucket, tone }: { title: string; bucket: SummaryBucket; tone?: 'overdue' }) {
  return (
    <div className={tone ? `summary-card summary-card--${tone}` : 'summary-card'}>
      <p className="summary-card__title">{title}</p>
      {bucketAmounts(bucket).map((amount) => (
        <p key={amount} className="summary-card__amount">
          {amount}
        </p>
      ))}
      <p className="summary-card__count">{bucket.count} ინვოისი</p>
    </div>
  );
}

function InvoiceArchive({ companyId }: { companyId: number }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [sort, setSort] = useState<TableSort>({ key: 'date', dir: 'desc' });
  const [invoices, setInvoices] = useState<InvoiceListItem[] | null>(null);
  const [summary, setSummary] = useState<InvoiceSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [paymentsFor, setPaymentsFor] = useState<number | null>(null);
  const [toDelete, setToDelete] = useState<InvoiceListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const params = useCallback(() => {
    const search = new URLSearchParams();
    if (query.trim()) search.set('q', query.trim());
    if (status) search.set('status', status);
    if (from) search.set('from', from);
    if (to) search.set('to', to);
    search.set('sort', sort.key);
    search.set('dir', sort.dir);
    return search;
  }, [query, status, from, to, sort]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () => {
        Promise.all([
          api.get<InvoiceListItem[]>(`/companies/${companyId}/invoices?${params()}`),
          api.get<InvoiceSummary>(`/companies/${companyId}/invoices/summary`),
        ])
          .then(([list, cards]) => {
            if (cancelled) return;
            setInvoices(list);
            setSummary(cards);
            setError(null);
          })
          .catch((e) => !cancelled && setError(errorMessage(e)));
      },
      query ? 250 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [companyId, params, query, reloadKey]);

  const reload = () => setReloadKey((key) => key + 1);

  const run = async (action: () => Promise<unknown>, success?: string) => {
    setBanner(null);
    try {
      await action();
      if (success) setBanner({ kind: 'success', text: success });
      reload();
    } catch (e) {
      setBanner({ kind: 'error', text: errorMessage(e) });
    }
  };

  const setStatusOf = (invoice: InvoiceListItem, next: 'DRAFT' | 'SENT' | 'PAID') =>
    run(() => api.patch<InvoiceDto>(`/invoices/${invoice.id}/status`, { status: next }), `№ ${invoice.number}: სტატუსი შეიცვალა`);

  const onSort = (key: string) =>
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'date' || key === 'number' || key === 'total' ? 'desc' : 'asc' },
    );

  const columns: TableColumn<InvoiceListItem>[] = [
    {
      key: 'number',
      header: '№',
      width: '150px',
      sortable: true,
      render: (invoice) => (
        <Link to={`/invoices/${invoice.id}/edit`} className="invoice-number">
          {invoice.number}
        </Link>
      ),
    },
    { key: 'date', header: 'თარიღი', width: '110px', sortable: true, render: (invoice) => isoToDisplay(invoice.date) },
    {
      key: 'customer',
      header: 'მყიდველი',
      sortable: true,
      render: (invoice) => invoice.customerName || <span className="muted">—</span>,
    },
    {
      key: 'total',
      header: 'თანხა',
      width: '150px',
      align: 'right',
      sortable: true,
      render: (invoice) => (
        <span className="amount-cell">
          <b>{formatMoney(invoice.total, invoice.currency)}</b>
          {invoice.paid > 0 && invoice.remaining > 0 && (
            <span className="amount-cell__left">დარჩა {formatMoney(invoice.remaining, invoice.currency)}</span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'სტატუსი',
      width: '170px',
      sortable: true,
      render: (invoice) => (
        <span className="status-cell">
          <StatusBadge status={invoice.displayStatus} />
          {invoice.dueDate && invoice.displayStatus === 'OVERDUE' && <span className="muted">ვადა {isoToDisplay(invoice.dueDate)}</span>}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      width: '64px',
      render: (invoice) => (
        <ActionsMenu
          label={`${invoice.number}: მოქმედებები`}
          actions={[
            { label: 'გახსნა', onSelect: () => navigate(`/invoices/${invoice.id}/edit`) },
            { label: 'PDF', onSelect: () => void run(() => downloadInvoicePdf(invoice.id)) },
            { label: 'ბეჭდვა', onSelect: () => void run(() => printInvoice(invoice.id)) },
            { label: 'დუბლირება', onSelect: () => navigate(`/invoices/new?from=${invoice.id}`) },
            {
              // Something left to pay: record a payment; fully paid: just look at the payments.
              label: invoice.remaining > 0 ? 'გადახდის ჩანიშვნა' : 'გადახდები',
              hidden: invoice.displayStatus === 'DRAFT',
              onSelect: () => setPaymentsFor(invoice.id),
            },
            {
              label: 'მონიშნე გადახდილად',
              hidden: invoice.displayStatus === 'DRAFT' || invoice.displayStatus === 'PAID',
              onSelect: () => void setStatusOf(invoice, 'PAID'),
            },
            {
              label: 'მონიშნე გაგზავნილად',
              hidden: !(invoice.status === 'DRAFT' || (invoice.status === 'PAID' && invoice.paid < invoice.total)),
              onSelect: () => void setStatusOf(invoice, 'SENT'),
            },
            {
              label: 'მონახაზად დაბრუნება',
              hidden: invoice.status === 'DRAFT' || invoice.paid > 0,
              onSelect: () => void setStatusOf(invoice, 'DRAFT'),
            },
            { label: 'წაშლა', danger: true, onSelect: () => setToDelete(invoice) },
          ]}
        />
      ),
    },
  ];

  const filtering = Boolean(query.trim() || status || from || to);
  const empty =
    invoices?.length === 0 ? (
      filtering ? (
        <EmptyState title="ასეთი ინვოისი ვერ მოიძებნა" text="შეცვალე ძებნა ან ფილტრი." />
      ) : (
        <div className="empty-state">
          <p className="empty-state__title">ინვოისები ჯერ არ არის</p>
          <p className="empty-state__text">აქ გამოჩნდება ყველა გამოწერილი ინვოისი.</p>
          <Link to="/invoices/new" className="button button--primary">
            + ახალი ინვოისი
          </Link>
        </div>
      )
    ) : null;

  return (
    <Page
      title="ინვოისები"
      actions={
        <>
          <a className="button button--secondary" href={`/api/companies/${companyId}/invoices/export.xlsx?${params()}`} download>
            Excel
          </a>
          <Link to="/invoices/new" className="button button--primary">
            + ახალი ინვოისი
          </Link>
        </>
      }
    >
      {banner && (
        <p className={banner.kind === 'error' ? 'banner banner--error' : 'banner banner--success'} role={banner.kind === 'error' ? 'alert' : 'status'}>
          {banner.text}
        </p>
      )}

      {summary && (
        <div className="summary-cards">
          <SummaryCard title="ამ თვეში გამოწერილი" bucket={summary.issuedThisMonth} />
          <SummaryCard title="გადასახდელი" bucket={summary.outstanding} />
          <SummaryCard title="ვადაგადაცილებული" bucket={summary.overdue} tone="overdue" />
        </div>
      )}

      <RemindersCard
        companyId={companyId}
        version={reloadKey}
        onSent={(text) => {
          setBanner({ kind: 'success', text });
          reload();
        }}
      />

      <Card padded={false}>
        <div className="list-toolbar invoice-toolbar">
          <label className="list-toolbar__search">
            <span className="visually-hidden">ძებნა</span>
            <input
              type="search"
              className="control"
              placeholder="ძებნა: ნომერი, მყიდველი, თარიღი"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className="filter-chips" role="group" aria-label="სტატუსის ფილტრი">
            {STATUS_FILTERS.map((filter) => (
              <button
                key={filter.value || 'all'}
                type="button"
                className={status === filter.value ? 'chip chip--active' : 'chip'}
                aria-pressed={status === filter.value}
                onClick={() => setStatus(filter.value)}
              >
                {filter.label}
              </button>
            ))}
          </div>
          <div className="date-range">
            <DateField label="თარიღიდან" value={from} optional onChange={setFrom} />
            <DateField label="თარიღამდე" value={to} optional onChange={setTo} />
          </div>
        </div>
        {error && <p className="field__message field__message--error list-error">{error}</p>}
        {invoices === null && !error ? (
          <p className="muted list-loading">იტვირთება…</p>
        ) : (
          invoices && (
            <Table
              columns={columns}
              rows={invoices}
              rowKey={(invoice) => invoice.id}
              empty={empty}
              minWidth={760}
              sort={sort}
              onSort={onSort}
            />
          )
        )}
        {invoices && invoices.length > 0 && <p className="muted list-footer">სულ: {invoices.length}</p>}
      </Card>

      <PaymentsDialog invoiceId={paymentsFor} onClose={() => setPaymentsFor(null)} onChanged={reload} />
      <ConfirmDialog
        open={toDelete !== null}
        title={`წაიშალოს ინვოისი № ${toDelete?.number ?? ''}?`}
        message="ინვოისი სიიდან გაქრება. მისი ნომერი სხვა ინვოისს აღარ მიენიჭება."
        confirmLabel="წაშლა"
        danger
        busy={deleting}
        onConfirm={async () => {
          if (!toDelete) return;
          setDeleting(true);
          const invoice = toDelete;
          await run(() => api.delete(`/invoices/${invoice.id}`), `ინვოისი № ${invoice.number} წაიშალა`);
          setDeleting(false);
          setToDelete(null);
        }}
        onCancel={() => setToDelete(null)}
      />
    </Page>
  );
}
