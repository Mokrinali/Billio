// The sales report as an A4 page for the PDF.
import {
  formatMoney,
  formatQuantity,
  isoToDisplay,
  monthLabel,
  niceScale,
  type CurrencyReport,
  type ReportDto,
} from '@billio/shared';
import { escapeHtml as esc } from './invoiceHtml.ts';
import { embeddedFontCss } from './fonts.ts';

const GREEN = '#0F6B5C';

/** Bars for each month; values in minor units, axis in whole currency units. */
export function salesChartSvg(report: CurrencyReport): string {
  const width = 680;
  const height = 220;
  const left = 64;
  const bottom = 28;
  const top = 10;
  const plotWidth = width - left - 8;
  const plotHeight = height - top - bottom;
  const { max, ticks } = niceScale(Math.max(...report.months.map((month) => month.total)) / 100);
  const multiYear = new Set(report.months.map((month) => month.month.slice(0, 4))).size > 1;
  const slot = plotWidth / report.months.length;
  const barWidth = Math.max(2, Math.min(36, slot - 2));
  const y = (value: number) => top + plotHeight - (value / max) * plotHeight;

  const grid = ticks
    .map(
      (tick) =>
        `<line x1="${left}" x2="${width - 8}" y1="${y(tick)}" y2="${y(tick)}" stroke="#E2E8E5" stroke-width="1"/>` +
        `<text x="${left - 6}" y="${y(tick) + 3}" text-anchor="end" font-size="9" fill="#56635F">${tick.toLocaleString('en-US')}</text>`,
    )
    .join('');
  const labelEvery = Math.ceil(report.months.length / 12);
  const bars = report.months
    .map((month, index) => {
      const x = left + index * slot + (slot - barWidth) / 2;
      const barTop = y(month.total / 100);
      const barHeight = top + plotHeight - barTop;
      const radius = Math.min(4, barWidth / 2, barHeight);
      const bar =
        month.total > 0
          ? `<path d="M${x},${top + plotHeight} V${barTop + radius} Q${x},${barTop} ${x + radius},${barTop} H${x + barWidth - radius} Q${x + barWidth},${barTop} ${x + barWidth},${barTop + radius} V${top + plotHeight} Z" fill="${GREEN}"/>`
          : '';
      const label =
        index % labelEvery === 0
          ? `<text x="${x + barWidth / 2}" y="${height - 10}" text-anchor="middle" font-size="9" fill="#56635F">${esc(monthLabel(month.month, multiYear))}</text>`
          : '';
      return bar + label;
    })
    .join('');
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="გაყიდვები თვეების მიხედვით">${grid}<line x1="${left}" x2="${width - 8}" y1="${top + plotHeight}" y2="${top + plotHeight}" stroke="#56635F" stroke-width="1"/>${bars}</svg>`;
}

function table(headers: string[], rows: string[][], numericFrom: number): string {
  if (rows.length === 0) return '<p class="empty">მონაცემები არ არის</p>';
  const cell = (value: string, index: number, tag: 'th' | 'td') => `<${tag}${index >= numericFrom ? ' class="num"' : ''}>${value}</${tag}>`;
  return `<table><thead><tr>${headers.map((header, index) => cell(esc(header), index, 'th')).join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((value, index) => cell(value, index, 'td')).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

function currencySection(report: CurrencyReport): string {
  const money = (minor: number) => esc(formatMoney(minor, report.currency));
  return `<section class="currency">
  <h2>${esc(report.currency)}</h2>
  <div class="totals">
    <div><span>გაყიდვები</span><strong>${money(report.salesTotal)}</strong><small>${report.invoiceCount} ინვოისი</small></div>
    <div><span>გადახდილი</span><strong>${money(report.paidTotal)}</strong></div>
    <div><span>გადაუხდელი</span><strong>${money(report.unpaidTotal)}</strong></div>
  </div>
  <h3>გაყიდვები თვეების მიხედვით</h3>
  ${salesChartSvg(report)}
  <div class="keep">
  <h3>გადაუხდელი თანხები მყიდველების მიხედვით</h3>
  ${table(['მყიდველი', 'ინვოისი', 'გადაუხდელი'], report.unpaidByCustomer.map((row) => [esc(row.name), String(row.count), money(row.total)]), 1)}
  </div>
  <div class="keep">
  <h3>ტოპ 10 მყიდველი</h3>
  ${table(['#', 'მყიდველი', 'ინვოისი', 'თანხა'], report.topCustomers.map((row, index) => [String(index + 1), esc(row.name), String(row.count), money(row.total)]), 2)}
  </div>
  <div class="keep">
  <h3>ტოპ 10 პროდუქტი</h3>
  ${table(
    ['#', 'დასახელება', 'რაოდენობა', 'თანხა'],
    report.topProducts.map((row, index) => [String(index + 1), esc(row.name), esc(`${formatQuantity(row.quantity)} ${row.unit}`.trim()), money(row.total)]),
    2,
  )}
  </div>
</section>`;
}

export function reportHtml(report: ReportDto, companyName: string): string {
  const period = `${isoToDisplay(report.from)} – ${isoToDisplay(report.to)}`;
  const body =
    report.currencies.length > 0
      ? report.currencies.map(currencySection).join('')
      : '<p class="empty">ამ პერიოდში გამოწერილი ინვოისი არ არის.</p>';
  return `<!doctype html>
<html lang="ka"><head><meta charset="utf-8"><title>ანგარიში ${esc(period)}</title>
<style>
${embeddedFontCss()}
@page { size: A4; margin: 14mm 14mm 16mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'Noto Sans', 'Noto Sans Georgian', sans-serif; font-size: 9.5pt; color: #1A2421; }
h1 { font-size: 16pt; margin: 0 0 2mm; }
.meta { color: #56635F; margin: 0 0 6mm; }
h2 { font-size: 13pt; margin: 0 0 3mm; color: ${GREEN}; border-bottom: 1px solid #E2E8E5; padding-bottom: 1.5mm; }
h3 { font-size: 10.5pt; margin: 5mm 0 2mm; }
.currency + .currency { break-before: page; }
.totals { display: flex; gap: 4mm; }
.totals div { flex: 1; border: 1px solid #E2E8E5; border-radius: 2mm; padding: 2.5mm 3mm; }
.totals span, .totals small { display: block; color: #56635F; font-size: 8.5pt; }
.totals strong { display: block; font-size: 12pt; margin: 1mm 0; }
.chart { display: block; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 1.6mm 2mm; border-bottom: 1px solid #E2E8E5; }
th { font-weight: 600; color: #56635F; font-size: 8.5pt; }
.num { text-align: right; white-space: nowrap; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
.keep { break-inside: avoid; }
.empty { color: #56635F; }
</style></head>
<body>
<h1>გაყიდვების ანგარიში</h1>
<p class="meta">${esc(companyName)} · ${esc(period)}</p>
${body}
</body></html>`;
}
