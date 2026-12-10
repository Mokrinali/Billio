import {
  addDaysIso,
  RS_DOC_TYPE_LABEL,
  RS_KIND_LABEL,
  RS_LIST_MAX_DAYS,
  toIsoDate,
  type CompanyDto,
  type RsKind,
  type RsListItemDto,
  type RsSide,
} from '@billio/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { DateField } from '../../components/DateField.tsx';
import { Pagination } from '../../components/Pagination.tsx';
import { Table, type TableColumn } from '../../components/Table.tsx';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { RequireCompany } from '../../layout/RequireCompany.tsx';
import '../invoices/invoices.css';
import { RsDocumentDialog, type RsDocumentTarget } from './RsDocumentDialog.tsx';
import { formatRsDateTime, gel, RsStatusPill } from './RsDocumentView.tsx';
import './rs.css';

export function RsPage() {
  return <RequireCompany title="RS.ge">{(companyId) => <RsDocuments key={companyId} companyId={companyId} />}</RequireCompany>;
}

const SIDE_LABEL: Record<RsSide, string> = { issued: 'გაცემული', received: 'მიღებული' };

/** Rows per page: RS returns the whole period at once, so the list is paged here. */
const RS_PAGE_SIZE = 50;

/** RS lists oldest first; the newest documents come first here (by activation, else creation). */
function newestFirst(rows: RsListItemDto[]): RsListItemDto[] {
  const at = (row: RsListItemDto) => row.activateDate ?? row.createDate ?? '';
  return [...rows].sort((a, b) => at(b).localeCompare(at(a)) || b.rsId - a.rsId);
}

/** Whole days from one YYYY-MM-DD to another. */
function daysBetween(from: string, to: string): number {
  const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

function periodError(from: string, to: string): string | null {
  const days = daysBetween(from, to);
  if (days < 0) return '„მდე“ თარიღი „დან“ თარიღზე ადრე ვერ იქნება';
  if (days > RS_LIST_MAX_DAYS) return `პერიოდი ${RS_LIST_MAX_DAYS} დღეზე გრძელი ვერ იქნება`;
  return null;
}

/** /rs: waybills and tax documents on RS, issued and received, for a period. */
function RsDocuments({ companyId }: { companyId: number }) {
  const today = toIsoDate(new Date());
  const [company, setCompany] = useState<CompanyDto | null>(null);
  const [companyError, setCompanyError] = useState<string | null>(null);
  const [kind, setKind] = useState<RsKind>('WAYBILL');
  const [side, setSide] = useState<RsSide>('issued');
  const [period, setPeriod] = useState({ from: addDaysIso(today, -30), to: today });
  const [rows, setRows] = useState<RsListItemDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [opened, setOpened] = useState<RsDocumentTarget | null>(null);
  const [page, setPage] = useState(0);

  useEffect(() => {
    api
      .get<CompanyDto>(`/companies/${companyId}`)
      .then((loaded) => {
        setCompany(loaded);
        if (!loaded.rsWaybillEnabled && loaded.rsTaxDocumentEnabled) setKind('TAX_DOCUMENT');
      })
      .catch((e) => setCompanyError(errorMessage(e)));
  }, [companyId]);

  const kinds: RsKind[] = company
    ? [...(company.rsWaybillEnabled ? (['WAYBILL'] as const) : []), ...(company.rsTaxDocumentEnabled ? (['TAX_DOCUMENT'] as const) : [])]
    : [];
  const enabled = kinds.includes(kind);
  const badPeriod = periodError(period.from, period.to);
  const query = `kind=${kind}&side=${side}&from=${period.from}&to=${period.to}`;

  useEffect(() => {
    if (!enabled || badPeriod) return;
    let cancelled = false;
    setRows(null);
    setError(null);
    api
      .get<RsListItemDto[]>(`/companies/${companyId}/rs/list?${query}`)
      .then((list) => !cancelled && setRows(newestFirst(list)))
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [companyId, query, enabled, badPeriod, version]);

  // A new list starts from its first page; a refresh after an action keeps the page if it still exists.
  useEffect(() => setPage(0), [query]);
  const pageCount = rows ? Math.max(1, Math.ceil(rows.length / RS_PAGE_SIZE)) : 1;
  const shownPage = Math.min(page, pageCount - 1);
  const pageRows = rows ? rows.slice(shownPage * RS_PAGE_SIZE, (shownPage + 1) * RS_PAGE_SIZE) : [];
  const tableTop = useRef<HTMLDivElement>(null);
  const goToPage = (next: number) => {
    setPage(next);
    tableTop.current?.scrollIntoView({ block: 'start' });
  };

  const columns: TableColumn<RsListItemDto>[] = [
    { key: 'number', header: 'ნომერი', width: '130px', render: (row) => row.number || '—' },
    { key: 'date', header: 'თარიღი', width: '140px', render: (row) => formatRsDateTime(row.activateDate ?? row.createDate) },
    {
      key: 'partner',
      header: side === 'issued' ? 'მყიდველი' : 'გამყიდველი',
      render: (row) => (
        <span className="rs-partner">
          <span>{row.partnerName || '—'}</span>
          {row.partnerTin && <span className="muted">{row.partnerTin}</span>}
        </span>
      ),
    },
    { key: 'type', header: 'ტიპი', width: '150px', render: (row) => RS_DOC_TYPE_LABEL[row.type] ?? (row.type ? String(row.type) : '—') },
    {
      key: 'status',
      header: 'სტატუსი',
      width: '150px',
      render: (row) => (
        <>
          <RsStatusPill kind={row.kind} status={row.status} text={row.statusText} />
          {side === 'received' && row.confirmed && <span className="muted"> ✓</span>}
        </>
      ),
    },
    { key: 'amount', header: 'თანხა', align: 'right', width: '130px', render: (row) => gel(row.amount) },
    {
      key: 'invoice',
      header: 'ინვოისი',
      width: '110px',
      render: (row) => (row.invoice ? <Link to={`/invoices/${row.invoice.id}/edit`}>№ {row.invoice.number}</Link> : '—'),
    },
    {
      key: 'open',
      header: '',
      width: '100px',
      render: (row) => (
        <Button variant="secondary" onClick={() => setOpened({ kind: row.kind, rsId: row.rsId, side })}>
          გახსნა
        </Button>
      ),
    },
  ];

  if (companyError) {
    return (
      <Page title="RS.ge">
        <Card>
          <EmptyState title="მონაცემები ვერ ჩაიტვირთა" text={companyError} />
        </Card>
      </Page>
    );
  }
  if (!company) {
    return (
      <Page title="RS.ge">
        <p className="muted">იტვირთება…</p>
      </Page>
    );
  }
  if (kinds.length === 0) {
    return (
      <Page title="RS.ge">
        <Card>
          <EmptyState title="RS-თან კავშირი არ არის დაყენებული" text="RS-ის მომხმარებელი და პაროლი მიუთითე პარამეტრებში." />
          <p>
            <Link to="/settings">პარამეტრები</Link>
          </p>
        </Card>
      </Page>
    );
  }

  return (
    <Page title="RS.ge" subtitle="ზედნადებები და საგადასახადო დოკუმენტები, როგორც RS-ზეა.">
      <Card>
        <div className="rs-filters">
          <div className="rs-filters__chips">
            <div className="filter-chips" role="group" aria-label="დოკუმენტის სახე">
              {kinds.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={value === kind ? 'chip chip--active' : 'chip'}
                  aria-pressed={value === kind}
                  onClick={() => setKind(value)}
                >
                  {RS_KIND_LABEL[value]}
                </button>
              ))}
            </div>
            <div className="filter-chips" role="group" aria-label="მხარე">
              {(['issued', 'received'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={value === side ? 'chip chip--active' : 'chip'}
                  aria-pressed={value === side}
                  onClick={() => setSide(value)}
                >
                  {SIDE_LABEL[value]}
                </button>
              ))}
            </div>
          </div>
          <div className="rs-filters__dates">
            <DateField label="დან" value={period.from} onChange={(from) => from && setPeriod((p) => ({ ...p, from }))} />
            <DateField label="მდე" value={period.to} onChange={(to) => to && setPeriod((p) => ({ ...p, to }))} error={badPeriod ?? undefined} />
          </div>
        </div>
      </Card>

      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}
      {!badPeriod && !error && (
        <div ref={tableTop} className="rs-list">
          <Card padded={false}>
            {rows === null ? (
              <p className="muted rs-loading">RS-დან იტვირთება…</p>
            ) : (
              <>
                <Table
                  columns={columns}
                  rows={pageRows}
                  rowKey={(row) => row.rsId}
                  minWidth={900}
                  empty={<EmptyState title="ამ პერიოდში დოკუმენტი არ არის" text="აირჩიე სხვა პერიოდი ან მხარე." />}
                />
                <Pagination page={shownPage} pageSize={RS_PAGE_SIZE} total={rows.length} onPage={goToPage} />
              </>
            )}
          </Card>
        </div>
      )}

      <RsDocumentDialog
        companyId={companyId}
        target={opened}
        onClose={() => setOpened(null)}
        onChanged={() => setVersion((v) => v + 1)}
      />
    </Page>
  );
}
