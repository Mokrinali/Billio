// Invoice calculation. All money is in minor units (tetri / cents), quantities in thousandths,
// percentages in basis points (1850 = 18.50%). Every rounding is half-up to a whole minor unit,
// and each total is derived from the rounded parts, so the parts always add up exactly.
import type { VatMode } from './constants.ts';

export const DEFAULT_VAT_RATE_BP = 1800;
export const QUANTITY_SCALE = 1000;
export const PERCENT_SCALE = 10000; // 100% = 10000 bp

export type DiscountType = 'PERCENT' | 'AMOUNT';

export interface Discount {
  type: DiscountType | null;
  /** Basis points for PERCENT, minor units for AMOUNT. */
  value: number;
}

export interface LineInput {
  /** Thousandths: 2500 = 2.5 */
  quantity: number;
  /** Minor units */
  unitPrice: number;
  discount: Discount;
}

export interface LineResult {
  /** quantity × price, before the line discount */
  gross: number;
  discount: number;
  /** After the line discount; this is the line's "ჯამი". */
  total: number;
}

export interface InvoiceTotals {
  lines: LineResult[];
  /** Sum of line totals */
  subtotal: number;
  /** Discount on the whole invoice */
  discount: number;
  /** Amount without VAT */
  net: number;
  vat: number;
  /** Amount to pay */
  total: number;
}

export class InvoiceMathError extends Error {}

/** round(a × b ÷ c), half-up, exact for large values (BigInt). Inputs must be non-negative integers. */
export function mulDivRound(a: number, b: number, c: number): number {
  const product = BigInt(a) * BigInt(b);
  const divisor = BigInt(c);
  const result = (product * 2n + divisor) / (divisor * 2n);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new InvoiceMathError('თანხა ძალიან დიდია');
  return Number(result);
}

function discountAmount(base: number, discount: Discount): number {
  if (!discount.type || discount.value <= 0) return 0;
  if (discount.type === 'PERCENT') {
    if (discount.value > PERCENT_SCALE) throw new InvoiceMathError('ფასდაკლება 100%-ზე მეტია');
    // Round the amount after the discount (what the reader checks: 62.50 × 95% = 59.375 → 59.38),
    // and derive the discount from it, so the two always add up to the base.
    return base - mulDivRound(base, PERCENT_SCALE - discount.value, PERCENT_SCALE);
  }
  if (discount.value > base) throw new InvoiceMathError('ფასდაკლება თანხაზე მეტია');
  return discount.value;
}

export function calculateLine(line: LineInput): LineResult {
  if (!Number.isSafeInteger(line.quantity) || line.quantity < 0) throw new InvoiceMathError('არასწორი რაოდენობა');
  if (!Number.isSafeInteger(line.unitPrice) || line.unitPrice < 0) throw new InvoiceMathError('არასწორი ფასი');
  const gross = mulDivRound(line.quantity, line.unitPrice, QUANTITY_SCALE);
  const discount = discountAmount(gross, line.discount);
  return { gross, discount, total: gross - discount };
}

/**
 * Totals for the whole invoice.
 * - INCLUDED: prices contain VAT; VAT is taken out of the final amount: net = total ÷ 1.18.
 * - ADDED: prices are without VAT; VAT is added on top: vat = net × 18%.
 * - NONE: no VAT.
 * VAT is computed once on the invoice total (not per line), so there is no rounding drift.
 */
export function calculateInvoice(
  lines: LineInput[],
  vatMode: VatMode,
  invoiceDiscount: Discount,
  vatRateBp = DEFAULT_VAT_RATE_BP,
): InvoiceTotals {
  const lineResults = lines.map(calculateLine);
  const subtotal = lineResults.reduce((sum, line) => sum + line.total, 0);
  const discount = discountAmount(subtotal, invoiceDiscount);
  const afterDiscount = subtotal - discount;

  let net: number;
  let vat: number;
  let total: number;
  if (vatMode === 'INCLUDED') {
    total = afterDiscount;
    net = mulDivRound(total, PERCENT_SCALE, PERCENT_SCALE + vatRateBp);
    vat = total - net;
  } else if (vatMode === 'ADDED') {
    net = afterDiscount;
    vat = mulDivRound(net, vatRateBp, PERCENT_SCALE);
    total = net + vat;
  } else {
    net = afterDiscount;
    vat = 0;
    total = afterDiscount;
  }
  if (!Number.isSafeInteger(total)) throw new InvoiceMathError('თანხა ძალიან დიდია');
  return { lines: lineResults, subtotal, discount, net, vat, total };
}

// Parsing of what people type into the invoice form.

/** "2", "2.5", "2,5", "1 000" -> thousandths. Null when empty, "invalid" when not a number with up to 3 decimals. */
export function parseQuantity(input: string): number | null | 'invalid' {
  const cleaned = input.replace(/[\s ]/g, '').replace(',', '.');
  if (cleaned === '') return null;
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(cleaned);
  if (!match) return 'invalid';
  const value = Number(match[1]) * QUANTITY_SCALE + Number((match[2] ?? '').padEnd(3, '0'));
  return Number.isSafeInteger(value) && value <= 1_000_000_000_000 ? value : 'invalid';
}

/** 2500 -> "2.5", 8000 -> "8" */
export function formatQuantity(thousandths: number): string {
  const whole = Math.trunc(thousandths / QUANTITY_SCALE);
  const fraction = (thousandths % QUANTITY_SCALE).toString().padStart(3, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** "10", "12.5", "12,5%" -> basis points. Null when empty, "invalid" otherwise (also above 100%). */
export function parsePercent(input: string): number | null | 'invalid' {
  const cleaned = input.replace(/[\s%]/g, '').replace(',', '.');
  if (cleaned === '') return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return 'invalid';
  const value = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return value <= PERCENT_SCALE ? value : 'invalid';
}

/** 1250 -> "12.5" */
export function formatPercent(bp: number): string {
  const whole = Math.trunc(bp / 100);
  const fraction = (bp % 100).toString().padStart(2, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}
