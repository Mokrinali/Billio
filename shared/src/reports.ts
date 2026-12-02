// Sales report: everything is counted per currency and never added across currencies.
import { toIsoDate } from './date.ts';
import { remainingAmount, type StatusInput } from './invoiceStatus.ts';
import { CURRENCIES } from './constants.ts';
import type { Currency } from './money.ts';

export const REPORT_TOP_COUNT = 10;

/** One invoice as the report needs it. Amounts in minor units, quantities in thousandths. */
export interface ReportInvoice extends StatusInput {
  /** YYYY-MM-DD */
  date: string;
  currency: Currency;
  customerId: number | null;
  customerName: string;
  items: { productId: number | null; name: string; unit: string; quantity: number; lineTotal: number }[];
}

export interface ReportMonth {
  /** YYYY-MM */
  month: string;
  total: number;
  count: number;
}

export interface ReportCustomerRow {
  customerId: number | null;
  name: string;
  total: number;
  count: number;
}

export interface ReportProductRow {
  productId: number | null;
  name: string;
  unit: string;
  /** thousandths */
  quantity: number;
  total: number;
}

export interface CurrencyReport {
  currency: Currency;
  invoiceCount: number;
  salesTotal: number;
  paidTotal: number;
  unpaidTotal: number;
  months: ReportMonth[];
  /** Customers with something left to pay, largest first; `total` is the unpaid amount. */
  unpaidByCustomer: ReportCustomerRow[];
  topCustomers: ReportCustomerRow[];
  /** Line totals after line discounts (before an invoice-wide discount). */
  topProducts: ReportProductRow[];
}

export interface ReportDto {
  from: string;
  to: string;
  /** Only currencies that have invoices in the period, in the usual order (GEL, USD, EUR). */
  currencies: CurrencyReport[];
}

/** Every month touched by the period: ("2026-11-15", "2027-01-02") -> 2026-11, 2026-12, 2027-01. */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  const last = to.slice(0, 7);
  for (;;) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (key > last) break;
    months.push(key);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

const MONTH_SHORT = ['იან', 'თებ', 'მარ', 'აპრ', 'მაი', 'ივნ', 'ივლ', 'აგვ', 'სექ', 'ოქტ', 'ნოე', 'დეკ'];
const MONTH_FULL = ['იანვარი', 'თებერვალი', 'მარტი', 'აპრილი', 'მაისი', 'ივნისი', 'ივლისი', 'აგვისტო', 'სექტემბერი', 'ოქტომბერი', 'ნოემბერი', 'დეკემბერი'];

/** "2026-03" -> "მარ" (or "მარ 26" when the chart spans more than one year). */
export function monthLabel(month: string, withYear = false): string {
  const name = MONTH_SHORT[Number(month.slice(5, 7)) - 1] ?? month;
  return withYear ? `${name} ${month.slice(2, 4)}` : name;
}

/** "2026-03" -> "მარტი 2026" */
export function monthLabelFull(month: string): string {
  return `${MONTH_FULL[Number(month.slice(5, 7)) - 1] ?? month} ${month.slice(0, 4)}`;
}

/** Invoices that count as sales: not drafts, dated inside the period (both ends included). */
export function buildReport(invoices: ReportInvoice[], from: string, to: string, today: string): ReportDto {
  const inPeriod = invoices.filter((invoice) => invoice.status !== 'DRAFT' && invoice.date >= from && invoice.date <= to);
  const months = monthsBetween(from, to);
  const currencies: CurrencyReport[] = [];

  for (const currency of CURRENCIES) {
    const list = inPeriod.filter((invoice) => invoice.currency === currency);
    if (list.length === 0) continue;

    const byMonth = new Map(months.map((month) => [month, { month, total: 0, count: 0 }]));
    const customers = new Map<string, ReportCustomerRow>();
    const unpaid = new Map<string, ReportCustomerRow>();
    const products = new Map<string, ReportProductRow>();
    let salesTotal = 0;
    let unpaidTotal = 0;

    for (const invoice of list) {
      salesTotal += invoice.total;
      const bucket = byMonth.get(invoice.date.slice(0, 7));
      if (bucket) {
        bucket.total += invoice.total;
        bucket.count += 1;
      }

      const customerKey = invoice.customerId !== null ? `id:${invoice.customerId}` : `name:${invoice.customerName}`;
      const customer = customers.get(customerKey) ?? { customerId: invoice.customerId, name: invoice.customerName, total: 0, count: 0 };
      customer.total += invoice.total;
      customer.count += 1;
      customers.set(customerKey, customer);

      const remaining = remainingAmount(invoice, today);
      if (remaining > 0) {
        unpaidTotal += remaining;
        const row = unpaid.get(customerKey) ?? { customerId: invoice.customerId, name: invoice.customerName, total: 0, count: 0 };
        row.total += remaining;
        row.count += 1;
        unpaid.set(customerKey, row);
      }

      for (const item of invoice.items) {
        const key = item.productId !== null ? `id:${item.productId}` : `name:${item.name.trim().toLocaleLowerCase('ka')}|${item.unit}`;
        const product = products.get(key) ?? { productId: item.productId, name: item.name, unit: item.unit, quantity: 0, total: 0 };
        product.quantity += item.quantity;
        product.total += item.lineTotal;
        products.set(key, product);
      }
    }

    const byTotal = <T extends { total: number; name: string }>(a: T, b: T) => b.total - a.total || a.name.localeCompare(b.name, 'ka');
    currencies.push({
      currency,
      invoiceCount: list.length,
      salesTotal,
      paidTotal: salesTotal - unpaidTotal,
      unpaidTotal,
      months: [...byMonth.values()],
      unpaidByCustomer: [...unpaid.values()].sort(byTotal),
      topCustomers: [...customers.values()].sort(byTotal).slice(0, REPORT_TOP_COUNT),
      topProducts: [...products.values()].sort(byTotal).slice(0, REPORT_TOP_COUNT),
    });
  }

  return { from, to, currencies };
}

/** A round top for a bar chart axis and 4–5 evenly spaced gridlines (0 included). */
export function niceScale(maxValue: number): { max: number; ticks: number[] } {
  if (maxValue <= 0) return { max: 100, ticks: [0, 25, 50, 75, 100] };
  // Ticks are whole lari: a step below 1 would round to repeated labels (0, 0, 1, 1).
  const rough = Math.max(1, maxValue / 4);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough) ?? 10 * power;
  const max = Math.ceil(maxValue / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= max + step / 2; value += step) ticks.push(Math.round(value));
  return { max, ticks };
}

export type ReportPreset = 'thisMonth' | 'thisYear' | 'lastYear' | 'last12';

export const REPORT_PRESET_LABEL: Record<ReportPreset, string> = {
  thisMonth: 'ეს თვე',
  thisYear: 'ეს წელი',
  lastYear: 'გასული წელი',
  last12: 'ბოლო 12 თვე',
};

/** The period for a quick choice, relative to today (YYYY-MM-DD). */
export function presetPeriod(preset: ReportPreset, today: string): { from: string; to: string } {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  switch (preset) {
    case 'thisMonth':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'thisYear':
      return { from: `${year}-01-01`, to: today };
    case 'lastYear':
      return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
    case 'last12': {
      const start = toIsoDate(new Date(year, month - 12, 1));
      return { from: start, to: today };
    }
  }
}

/** Longest period one report covers, so the chart stays readable. */
export const REPORT_MAX_MONTHS = 60;

export function reportPeriodError(from: string, to: string): string | null {
  if (from > to) return 'პერიოდის დასაწყისი დასასრულის შემდეგაა';
  if (monthsBetween(from, to).length > REPORT_MAX_MONTHS) return `პერიოდი მაქსიმუმ ${REPORT_MAX_MONTHS} თვეა`;
  return null;
}
