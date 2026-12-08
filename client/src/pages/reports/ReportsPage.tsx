import {
  formatMoney,
  formatQuantity,
  monthLabel,
  monthLabelFull,
  niceScale,
  presetPeriod,
  REPORT_PRESET_LABEL,
  reportPeriodError,
  toIsoDate,
  type CurrencyReport,
  type ReportCustomerRow,
  type ReportDto,
  type ReportPreset,
  type ReportProductRow,
} from '@billio/shared';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Card } from '../../components/Card.tsx';
import { DateField } from '../../components/DateField.tsx';
import { Table, type TableColumn } from '../../components/Table.tsx';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { RequireCompany } from '../../layout/RequireCompany.tsx';
import '../invoices/invoices.css';
import './reports.css';

export function ReportsPage() {
  return <RequireCompany title="ანგარიშგება">{(companyId) => <Reports key={companyId} companyId={companyId} />}</RequireCompany>;
}

const PRESETS: ReportPreset[] = ['thisMonth', 'thisYear', 'lastYear', 'last12'];

function Reports({ companyId }: { companyId: number }) {
  const today = toIsoDate(new Date());
  const [period, setPeriod] = useState(() => presetPeriod('thisYear', today));
  const [report, setReport] = useState<ReportDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const periodError = reportPeriodError(period.from, period.to);
  const query = `from=${period.from}&to=${period.to}`;

  useEffect(() => {
    if (periodError) return;
    let cancelled = false;
    setError(null);
    api
      .get<ReportDto>(`/companies/${companyId}/reports?${query}`)
      .then((data) => {
        if (!cancelled) setReport(data);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(errorMessage(e));
        // The figures on screen belong to the previous period: never show them under the new dates.
        setReport(null);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, query, periodError]);

  const activePreset = PRESETS.find((preset) => {
    const candidate = presetPeriod(preset, today);
    return candidate.from === period.from && candidate.to === period.to;
  });
  const canExport = !periodError && report !== null;

  return (
    <Page
      title="ანგარიშგება"
      subtitle="გაყიდვები და გადაუხდელი თანხები. მონახაზები არ ითვლება, სხვადასხვა ვალუტა ცალ-ცალკეა."
      actions={
        canExport && (
          <>
            <a className="button button--secondary" href={`/api/companies/${companyId}/reports/export.xlsx?${query}`} download>
              Excel
            </a>
            <a className="button button--secondary" href={`/api/companies/${companyId}/reports/export.pdf?${query}`} download>
              PDF
            </a>
          </>
        )
      }
    >
      <Card>
        <div className="report-period">
          <div className="filter-chips" role="group" aria-label="პერიოდი">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={preset === activePreset ? 'chip chip--active' : 'chip'}
                aria-pressed={preset === activePreset}
                onClick={() => setPeriod(presetPeriod(preset, today))}
              >
                {REPORT_PRESET_LABEL[preset]}
              </button>
            ))}
          </div>
          <div className="report-period__dates">
            <DateField label="დან" value={period.from} onChange={(from) => from && setPeriod((p) => ({ ...p, from }))} />
            <DateField label="მდე" value={period.to} onChange={(to) => to && setPeriod((p) => ({ ...p, to }))} error={periodError ?? undefined} />
          </div>
        </div>
      </Card>

      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}
      {!periodError && report === null && !error && <p className="muted">იტვირთება…</p>}
      {!periodError && report !== null && report.currencies.length === 0 && (
        <Card>
          <EmptyState title="ამ პერიოდში ინვოისი არ არის" text="აირჩიე სხვა პერიოდი, ან გამოწერე ინვოისი." />
        </Card>
      )}
      {!periodError && report?.currencies.map((currencyReport) => <CurrencySection key={currencyReport.currency} report={currencyReport} />)}
    </Page>
  );
}

function CurrencySection({ report }: { report: CurrencyReport }) {
  const money = (minor: number) => formatMoney(minor, report.currency);
  const customerColumns = (amountHeader: string, ranked: boolean): TableColumn<ReportCustomerRow & { rank: number }>[] => [
    ...(ranked ? [{ key: 'rank', header: '#', width: '44px', render: (row: { rank: number }) => row.rank }] : []),
    { key: 'name', header: 'მყიდველი', render: (row) => row.name || '—' },
    { key: 'count', header: 'ინვოისი', align: 'right', width: '90px', render: (row) => row.count },
    { key: 'total', header: amountHeader, align: 'right', width: '160px', render: (row) => money(row.total) },
  ];
  const productColumns: TableColumn<ReportProductRow & { rank: number }>[] = [
    { key: 'rank', header: '#', width: '44px', render: (row) => row.rank },
    { key: 'name', header: 'დასახელება', render: (row) => row.name },
    { key: 'quantity', header: 'რაოდენობა', align: 'right', width: '140px', render: (row) => `${formatQuantity(row.quantity)} ${row.unit}`.trim() },
    { key: 'total', header: 'თანხა', align: 'right', width: '160px', render: (row) => money(row.total) },
  ];
  const ranked = <T,>(rows: T[]) => rows.map((row, index) => ({ ...row, rank: index + 1 }));
  const empty = <p className="muted report-empty">მონაცემები არ არის</p>;

  return (
    <section className="report-currency" aria-label={`ანგარიში: ${report.currency}`}>
      <h2 className="report-currency__title">{report.currency}</h2>
      <div className="summary-cards">
        <div className="summary-card">
          <p className="summary-card__title">გაყიდვები</p>
          <p className="summary-card__amount">{money(report.salesTotal)}</p>
          <p className="summary-card__count">{report.invoiceCount} ინვოისი</p>
        </div>
        <div className="summary-card">
          <p className="summary-card__title">გადახდილი</p>
          <p className="summary-card__amount">{money(report.paidTotal)}</p>
        </div>
        <div className="summary-card summary-card--overdue">
          <p className="summary-card__title">გადაუხდელი</p>
          <p className="summary-card__amount">{money(report.unpaidTotal)}</p>
        </div>
      </div>

      <Card title="გაყიდვები თვეების მიხედვით">
        <SalesChart report={report} />
      </Card>

      <div className="report-grid">
        <Card title="გადაუხდელი თანხები მყიდველების მიხედვით" padded={false}>
          <Table columns={customerColumns('გადაუხდელი', false)} rows={ranked(report.unpaidByCustomer)} rowKey={(row) => row.rank} empty={empty} minWidth={420} />
        </Card>
        <Card title="ტოპ 10 მყიდველი" padded={false}>
          <Table columns={customerColumns('თანხა', true)} rows={ranked(report.topCustomers)} rowKey={(row) => row.rank} empty={empty} minWidth={420} />
        </Card>
      </div>
      <Card title="ტოპ 10 პროდუქტი" padded={false}>
        <Table columns={productColumns} rows={ranked(report.topProducts)} rowKey={(row) => row.rank} empty={empty} minWidth={480} />
      </Card>
    </section>
  );
}

/** One bar per month; hovering (or focusing) a bar shows its amount. */
function SalesChart({ report }: { report: CurrencyReport }) {
  const [active, setActive] = useState<number | null>(null);
  // Drawn at the real on-screen width, so the axis text stays readable on a phone instead of shrinking.
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(Math.max(260, Math.round(element.clientWidth))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const height = 240;
  const left = width < 480 ? 52 : 72;
  const right = 8;
  const top = 12;
  const bottom = 28;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const { max, ticks } = niceScale(Math.max(...report.months.map((month) => month.total)) / 100);
  const multiYear = new Set(report.months.map((month) => month.month.slice(0, 4))).size > 1;
  const slot = plotWidth / report.months.length;
  const barWidth = Math.max(3, Math.min(40, slot - 2));
  // About 36px per month label.
  const labelEvery = Math.ceil(report.months.length / Math.max(1, Math.min(12, Math.floor(plotWidth / 36))));
  const y = (value: number) => top + plotHeight - (value / max) * plotHeight;
  const baseline = top + plotHeight;
  const activeMonth = active === null ? null : report.months[active];

  return (
    <div className="sales-chart" ref={box}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`გაყიდვები თვეების მიხედვით, ${report.currency}`}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} className="sales-chart__grid" />
            <text x={left - 8} y={y(tick) + 4} textAnchor="end" className="sales-chart__axis">
              {tick.toLocaleString('en-US')}
            </text>
          </g>
        ))}
        <line x1={left} x2={width - right} y1={baseline} y2={baseline} className="sales-chart__baseline" />
        {report.months.map((month, index) => {
          const x = left + index * slot + (slot - barWidth) / 2;
          const barTop = y(month.total / 100);
          const barHeight = baseline - barTop;
          const radius = Math.min(4, barWidth / 2, barHeight);
          return (
            <g key={month.month}>
              {month.total > 0 && (
                <path
                  className={active === index ? 'sales-chart__bar sales-chart__bar--active' : 'sales-chart__bar'}
                  d={`M${x},${baseline} V${barTop + radius} Q${x},${barTop} ${x + radius},${barTop} H${x + barWidth - radius} Q${x + barWidth},${barTop} ${x + barWidth},${barTop + radius} V${baseline} Z`}
                />
              )}
              {/* The hit area covers the whole column, so short bars are easy to point at. */}
              <rect
                x={left + index * slot}
                y={top}
                width={slot}
                height={plotHeight}
                fill="transparent"
                tabIndex={0}
                aria-label={`${monthLabelFull(month.month)}: ${formatMoney(month.total, report.currency)}, ${month.count} ინვოისი`}
                onMouseEnter={() => setActive(index)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(index)}
                onBlur={() => setActive(null)}
              />
              {index % labelEvery === 0 && (
                <text x={x + barWidth / 2} y={height - 8} textAnchor="middle" className="sales-chart__axis">
                  {monthLabel(month.month, multiYear)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {activeMonth && active !== null && (
        <div
          className="sales-chart__tooltip"
          role="status"
          style={{
            left: `${((left + active * slot + slot / 2) / width) * 100}%`,
            top: `${(Math.max(top, y(activeMonth.total / 100)) / height) * 100}%`,
          }}
        >
          <strong>{monthLabelFull(activeMonth.month)}</strong>
          <span>{formatMoney(activeMonth.total, report.currency)}</span>
          <span className="muted">{activeMonth.count} ინვოისი</span>
        </div>
      )}
    </div>
  );
}
