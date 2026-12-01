import { formatMoney, isoToDisplay, type InvoiceDto, type QuoteListItem } from '@billio/shared';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../../api.ts';
import { ActionsMenu } from '../../components/ActionsMenu.tsx';
import { Card } from '../../components/Card.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { Table, type TableColumn } from '../../components/Table.tsx';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { RequireCompany } from '../../layout/RequireCompany.tsx';
import '../customers/customers.css';
import { downloadPdf, printDocument } from '../invoices/invoiceFiles.ts';
import '../invoices/invoices.css';

export function QuotesPage() {
  return (
    <RequireCompany title="კომერციული წინადადებები">{(companyId) => <QuoteList key={companyId} companyId={companyId} />}</RequireCompany>
  );
}

function QuoteList({ companyId }: { companyId: number }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [quotes, setQuotes] = useState<QuoteListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [toDelete, setToDelete] = useState<QuoteListItem | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () => {
        const params = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
        api
          .get<QuoteListItem[]>(`/companies/${companyId}/quotes${params}`)
          .then((list) => {
            if (!cancelled) {
              setQuotes(list);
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
  }, [companyId, query, reloadKey]);

  const run = async (action: () => Promise<unknown>) => {
    setBanner(null);
    try {
      await action();
    } catch (e) {
      setBanner({ kind: 'error', text: errorMessage(e) });
    }
  };

  const convert = (quote: QuoteListItem) =>
    run(async () => {
      const invoice = await api.post<InvoiceDto>(`/quotes/${quote.id}/convert`, {});
      navigate(`/invoices/${invoice.id}/edit`, { state: { saved: `ინვოისი შეიქმნა წინადადებიდან: № ${invoice.number}` } });
    });

  const columns: TableColumn<QuoteListItem>[] = [
    {
      key: 'number',
      header: '№',
      width: '150px',
      render: (quote) => (
        <Link to={`/quotes/${quote.id}/edit`} className="invoice-number">
          {quote.number}
        </Link>
      ),
    },
    { key: 'date', header: 'თარიღი', width: '110px', render: (quote) => isoToDisplay(quote.date) },
    { key: 'customer', header: 'მყიდველი', render: (quote) => quote.customerName },
    { key: 'total', header: 'თანხა', width: '150px', align: 'right', render: (quote) => <b>{formatMoney(quote.total, quote.currency)}</b> },
    {
      key: 'valid',
      header: 'ძალაშია -მდე',
      width: '150px',
      render: (quote) =>
        quote.validUntil ? (
          <span className="status-cell">
            {isoToDisplay(quote.validUntil)}
            {quote.expired && !quote.invoice && <span className="pill pill--muted">ვადაგასული</span>}
          </span>
        ) : (
          <span className="muted">—</span>
        ),
    },
    {
      key: 'invoice',
      header: 'ინვოისი',
      width: '150px',
      render: (quote) =>
        quote.invoice ? <Link to={`/invoices/${quote.invoice.id}/edit`}>№ {quote.invoice.number}</Link> : <span className="muted">—</span>,
    },
    {
      key: 'actions',
      header: '',
      width: '64px',
      render: (quote) => (
        <ActionsMenu
          label={`${quote.number}: მოქმედებები`}
          actions={[
            { label: 'გახსნა', onSelect: () => navigate(`/quotes/${quote.id}/edit`) },
            { label: 'PDF', onSelect: () => void run(() => downloadPdf(`/quotes/${quote.id}`)) },
            { label: 'ბეჭდვა', onSelect: () => void run(() => printDocument(`/quotes/${quote.id}`)) },
            { label: 'ინვოისად გადაქცევა', hidden: quote.invoice !== null, onSelect: () => void convert(quote) },
            { label: 'წაშლა', danger: true, onSelect: () => setToDelete(quote) },
          ]}
        />
      ),
    },
  ];

  const empty =
    quotes?.length === 0 ? (
      query.trim() ? (
        <EmptyState title={`„${query.trim()}“ ვერ მოიძებნა`} />
      ) : (
        <div className="empty-state">
          <p className="empty-state__title">წინადადებები ჯერ არ არის</p>
          <p className="empty-state__text">შექმენი წინადადება და მერე ერთი დაჭერით გადააქციე ინვოისად.</p>
          <Link to="/quotes/new" className="button button--primary">
            + ახალი წინადადება
          </Link>
        </div>
      )
    ) : null;

  return (
    <Page
      title="კომერციული წინადადებები"
      subtitle="იგივე ფორმა, რაც ინვოისი, საკუთარი ნუმერაციით"
      actions={
        <Link to="/quotes/new" className="button button--primary">
          + ახალი წინადადება
        </Link>
      }
    >
      {banner && (
        <p className={banner.kind === 'error' ? 'banner banner--error' : 'banner banner--success'} role={banner.kind === 'error' ? 'alert' : 'status'}>
          {banner.text}
        </p>
      )}
      <Card padded={false}>
        <div className="list-toolbar">
          <label className="list-toolbar__search">
            <span className="visually-hidden">ძებნა</span>
            <input
              type="search"
              className="control"
              placeholder="ძებნა: ნომერი ან მყიდველი"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        {error && <p className="field__message field__message--error list-error">{error}</p>}
        {quotes === null && !error ? (
          <p className="muted list-loading">იტვირთება…</p>
        ) : (
          quotes && <Table columns={columns} rows={quotes} rowKey={(quote) => quote.id} empty={empty} minWidth={820} />
        )}
        {quotes && quotes.length > 0 && <p className="muted list-footer">სულ: {quotes.length}</p>}
      </Card>
      <ConfirmDialog
        open={toDelete !== null}
        title={`წაიშალოს წინადადება № ${toDelete?.number ?? ''}?`}
        message="წინადადება სიიდან გაქრება. მისგან შექმნილი ინვოისი უცვლელი დარჩება."
        confirmLabel="წაშლა"
        danger
        onConfirm={async () => {
          const quote = toDelete;
          setToDelete(null);
          if (quote) {
            await run(() => api.delete(`/quotes/${quote.id}`));
            setReloadKey((key) => key + 1);
          }
        }}
        onCancel={() => setToDelete(null)}
      />
    </Page>
  );
}
