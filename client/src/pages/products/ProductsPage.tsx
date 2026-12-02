import { formatMoney, type CompanyDto, type ProductDto } from '@billio/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { Checkbox } from '../../components/Checkbox.tsx';
import { Table, type TableColumn } from '../../components/Table.tsx';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { RequireCompany } from '../../layout/RequireCompany.tsx';
import { VAT_MODE_LABEL } from '../../labels.ts';
import '../customers/customers.css';
import { ImportDialog } from './ImportDialog.tsx';
import { ProductFormDialog } from './ProductFormDialog.tsx';
import './products.css';

export function ProductsPage() {
  return (
    <RequireCompany title="პროდუქტები და სერვისები">
      {(companyId) => <ProductList key={companyId} companyId={companyId} />}
    </RequireCompany>
  );
}

function ProductList({ companyId }: { companyId: number }) {
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [products, setProducts] = useState<ProductDto[] | null>(null);
  const [company, setCompany] = useState<CompanyDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<ProductDto | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // The company gives the new product's default currency and VAT mode.
  const loadCompany = useCallback(
    () =>
      api.get<CompanyDto>(`/companies/${companyId}`).then((loaded) => {
        setCompany(loaded);
        return loaded;
      }),
    [companyId],
  );

  useEffect(() => {
    loadCompany().catch((e) => setError(errorMessage(e)));
  }, [loadCompany]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () => {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        if (showArchived) params.set('archived', '1');
        api
          .get<ProductDto[]>(`/companies/${companyId}/products?${params}`)
          .then((list) => {
            if (!cancelled) {
              setProducts(list);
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
    if (company) {
      setFormOpen(true);
      return;
    }
    // The first load failed (e.g. the server was restarting): try again instead of doing nothing.
    loadCompany()
      .then(() => setFormOpen(true))
      .catch((e) => setError(errorMessage(e)));
  };
  const reload = () => setReloadKey((key) => key + 1);

  const columns: TableColumn<ProductDto>[] = [
    {
      key: 'name',
      header: 'დასახელება',
      render: (product) => (
        <span className="customer-name">
          <button
            type="button"
            className="link-button product-name"
            onClick={() => {
              setEditing(product);
              setFormOpen(true);
            }}
          >
            {product.name}
          </button>
          {product.archived && <span className="pill pill--muted">დაარქივებული</span>}
        </span>
      ),
    },
    { key: 'unit', header: 'ერთეული', width: '110px', render: (product) => product.unit || <span className="muted">—</span> },
    {
      key: 'price',
      header: 'ფასი',
      width: '150px',
      align: 'right',
      render: (product) => <b>{formatMoney(product.price, product.currency)}</b>,
    },
    { key: 'vat', header: 'დღგ', width: '190px', render: (product) => VAT_MODE_LABEL[product.vatMode] },
  ];

  const hasSearch = query.trim() !== '';
  const empty =
    products?.length === 0 ? (
      hasSearch ? (
        <EmptyState title={`„${query.trim()}“ ვერ მოიძებნა`} text="სცადე დასახელების ნაწილი." />
      ) : showArchived ? (
        <EmptyState title="დაარქივებული პროდუქტები არ არის" />
      ) : (
        <div className="empty-state">
          <p className="empty-state__title">პროდუქტები ჯერ არ არის</p>
          <p className="empty-state__text">დაამატე სათითაოდ ან ერთად შემოიტანე Excel-იდან.</p>
          <div className="button-row">
            <Button onClick={openNew}>+ პროდუქტის დამატება</Button>
            <Button variant="secondary" onClick={() => setImportOpen(true)}>
              Excel-იდან იმპორტი
            </Button>
          </div>
        </div>
      )
    ) : null;

  return (
    <Page
      title="პროდუქტები და სერვისები"
      subtitle="ფასი და ერთეული ინვოისში თავისით ჩაიწერება"
      actions={
        <>
          <Button variant="secondary" onClick={() => setImportOpen(true)}>
            იმპორტი
          </Button>
          <a className="button button--secondary" href={`/api/companies/${companyId}/products/export.xlsx`} download>
            ექსპორტი
          </a>
          <Button onClick={openNew}>+ პროდუქტის დამატება</Button>
        </>
      }
    >
      <Card padded={false}>
        <div className="list-toolbar">
          <label className="list-toolbar__search">
            <span className="visually-hidden">ძებნა</span>
            <input
              type="search"
              className="control"
              placeholder="ძებნა დასახელებით"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <Checkbox label="დაარქივებულები" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
        </div>
        {error && <p className="field__message field__message--error list-error">{error}</p>}
        {products === null && !error ? (
          <p className="muted list-loading">იტვირთება…</p>
        ) : (
          products && <Table columns={columns} rows={products} rowKey={(product) => product.id} empty={empty} minWidth={640} />
        )}
        {products && products.length > 0 && (
          <p className="muted list-footer">სულ: {products.length}</p>
        )}
      </Card>

      {company && (
        <ProductFormDialog
          open={formOpen}
          companyId={companyId}
          defaults={company}
          product={editing}
          onClose={() => setFormOpen(false)}
          onChanged={() => {
            setFormOpen(false);
            reload();
          }}
        />
      )}
      <ImportDialog open={importOpen} companyId={companyId} onClose={() => setImportOpen(false)} onImported={reload} />
    </Page>
  );
}
