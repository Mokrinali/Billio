// The invoice form as the user types it (text fields), and its conversion to numbers.
import {
  AMOUNT_TOO_LARGE,
  AmountTooLargeError,
  totalsTooLarge,
  isAmbiguousQuantity,
  calculateInvoice,
  calculateLine,
  formatMinor,
  formatPercent,
  formatQuantity,
  InvoiceMathError,
  parsePercent,
  parsePrice,
  parseQuantity,
  toIsoDate,
  type BankAccountDto,
  type CompanyDto,
  type Currency,
  type DiscountType,
  type InvoiceDto,
  type InvoiceInput,
  type InvoiceTotals,
  type Language,
  type LineInput,
  type TermTemplateDto,
  type VatMode,
} from '@billio/shared';

export interface LineDraft {
  /** Stable React key; not saved. */
  key: string;
  productId: number | null;
  name: string;
  unit: string;
  quantity: string;
  price: string;
  discountType: DiscountType;
  discount: string;
}

export interface InvoiceDraft {
  /** Null: automatic number (assigned when saving). */
  number: string | null;
  date: string | null;
  dueDate: string | null;
  customerId: number | null;
  bankAccountId: number | null;
  currency: Currency;
  vatMode: VatMode;
  language: Language;
  discountType: DiscountType;
  discount: string;
  paymentTerms: string;
  deliveryTerms: string;
  note: string;
  items: LineDraft[];
}

let keyCounter = 0;
const nextKey = () => `line-${++keyCounter}`;

export function emptyLine(): LineDraft {
  return { key: nextKey(), productId: null, name: '', unit: '', quantity: '1', price: '', discountType: 'PERCENT', discount: '' };
}

export function newDraft(
  company: CompanyDto,
  accounts: BankAccountDto[],
  paymentTerms: TermTemplateDto[],
  today = new Date(),
): InvoiceDraft {
  const defaultTerm = paymentTerms.find((term) => term.id === company.defaultPaymentTermId);
  const defaultAccount = accounts.find((account) => account.isDefault) ?? accounts[0];
  return {
    number: null,
    date: toIsoDate(today),
    dueDate: null,
    customerId: null,
    bankAccountId: defaultAccount?.id ?? null,
    currency: company.defaultCurrency,
    vatMode: company.defaultVatMode,
    language: company.defaultLanguage,
    discountType: 'PERCENT',
    discount: '',
    paymentTerms: defaultTerm?.text ?? '',
    deliveryTerms: '',
    note: '',
    items: [emptyLine()],
  };
}

const discountText = (type: DiscountType | null, value: number) =>
  !type || value === 0 ? '' : type === 'PERCENT' ? formatPercent(value) : formatMinor(value);

/** The fields of a saved invoice (or a quote, with its "valid until" as dueDate) that the form shows. */
type SavedDocument = Pick<
  InvoiceDto,
  | 'number'
  | 'date'
  | 'dueDate'
  | 'customerId'
  | 'bankAccountId'
  | 'currency'
  | 'vatMode'
  | 'language'
  | 'discountType'
  | 'discountValue'
  | 'paymentTerms'
  | 'deliveryTerms'
  | 'note'
  | 'items'
>;

export function draftFromInvoice(invoice: SavedDocument): InvoiceDraft {
  return {
    number: invoice.number,
    date: invoice.date,
    dueDate: invoice.dueDate,
    customerId: invoice.customerId,
    bankAccountId: invoice.bankAccountId,
    currency: invoice.currency,
    vatMode: invoice.vatMode,
    language: invoice.language,
    discountType: invoice.discountType ?? 'PERCENT',
    discount: discountText(invoice.discountType, invoice.discountValue),
    paymentTerms: invoice.paymentTerms,
    deliveryTerms: invoice.deliveryTerms,
    note: invoice.note,
    items: invoice.items.map((item) => ({
      key: nextKey(),
      productId: item.productId,
      name: item.name,
      unit: item.unit,
      quantity: formatQuantity(item.quantity),
      price: formatMinor(item.unitPrice),
      discountType: item.discountType ?? 'PERCENT',
      discount: discountText(item.discountType, item.discountValue),
    })),
  };
}

/** A row the user has not filled at all is ignored. */
export function isBlankLine(line: LineDraft): boolean {
  return line.name.trim() === '' && line.price.trim() === '' && line.discount.trim() === '' && ['', '1'].includes(line.quantity.trim());
}

export interface LineErrors {
  name?: string;
  quantity?: string;
  price?: string;
  discount?: string;
}

function parseDiscount(type: DiscountType, text: string): { value: number } | { error: string } {
  if (text.trim() === '') return { value: 0 };
  const value = type === 'PERCENT' ? parsePercent(text) : parsePrice(text);
  if (value === 'invalid' || value === null) {
    return { error: type === 'PERCENT' ? 'პროცენტი 0-დან 100-მდე' : 'თანხა ვერ წავიკითხე' };
  }
  return { value };
}

export interface Evaluation {
  /** Per line: what is wrong with what was typed. */
  lineErrors: LineErrors[];
  discountError?: string;
  /** The document total is larger than the database can store. */
  totalError?: string;
  /** Line totals for display, by line index (0 for lines that cannot be computed yet). */
  lineTotals: number[];
  totals: InvoiceTotals;
  /** Lines that can be computed, ready for saving (blank rows left out). */
  inputs: { index: number; line: LineInput }[];
}

/** Live calculation of what is on screen. Lines with mistakes count as 0 until fixed. */
export function evaluate(draft: InvoiceDraft): Evaluation {
  const lineErrors: LineErrors[] = [];
  const lineTotals: number[] = [];
  const inputs: Evaluation['inputs'] = [];

  draft.items.forEach((item, index) => {
    const errors: LineErrors = {};
    lineErrors.push(errors);
    lineTotals.push(0);
    if (isBlankLine(item)) return;

    const quantity = parseQuantity(item.quantity);
    if (isAmbiguousQuantity(item.quantity)) errors.quantity = `გაურკვეველია: ჩაწერე ${item.quantity.replace(/\D/g, '')} ან ${item.quantity.replace(',', '.').replace(/0+$/, '').replace(/\.$/, '')}`;
    else if (quantity === 'invalid') errors.quantity = 'რიცხვი, მაქს. 3 ათწილადი';
    const price = parsePrice(item.price);
    if (price === 'invalid') errors.price = 'ფასი ვერ წავიკითხე';
    const discount = parseDiscount(item.discountType, item.discount);
    if ('error' in discount) errors.discount = discount.error;
    if (errors.quantity || errors.price || errors.discount) return;

    const line: LineInput = {
      quantity: (quantity as number | null) ?? 0,
      unitPrice: (price as number | null) ?? 0,
      discount: { type: item.discountType, value: (discount as { value: number }).value },
    };
    try {
      lineTotals[index] = calculateLine(line).total;
      inputs.push({ index, line });
    } catch (error) {
      const message = error instanceof InvoiceMathError ? error.message : 'შეცდომა';
      if (error instanceof AmountTooLargeError) errors.price = message;
      else errors.discount = message;
    }
  });

  let discountError: string | undefined;
  const lines = inputs.map((input) => input.line);
  let invoiceDiscount = parseDiscount(draft.discountType, draft.discount);
  if ('error' in invoiceDiscount) {
    discountError = invoiceDiscount.error;
    invoiceDiscount = { value: 0 };
  }
  let totals: InvoiceTotals;
  try {
    totals = calculateInvoice(lines, draft.vatMode, { type: draft.discountType, value: invoiceDiscount.value });
  } catch (error) {
    discountError = error instanceof InvoiceMathError ? error.message : 'შეცდომა';
    totals = calculateInvoice(lines, draft.vatMode, { type: null, value: 0 });
  }
  const totalError = totalsTooLarge(totals) ? AMOUNT_TOO_LARGE : undefined;

  return { lineErrors, discountError, totalError, lineTotals, totals, inputs };
}

export function hasErrors(evaluation: Evaluation): boolean {
  return Boolean(evaluation.discountError || evaluation.totalError) || evaluation.lineErrors.some((errors) => Object.keys(errors).length > 0);
}

/** What is sent to the server. Call only when `evaluate` found no errors. */
export function toInput(draft: InvoiceDraft, status: InvoiceInput['status'], evaluation: Evaluation): InvoiceInput {
  const discount = parseDiscount(draft.discountType, draft.discount);
  const discountValue = 'value' in discount ? discount.value : 0;
  return {
    status,
    number: draft.number,
    date: draft.date ?? toIsoDate(new Date()),
    dueDate: draft.dueDate,
    customerId: draft.customerId,
    bankAccountId: draft.bankAccountId,
    currency: draft.currency,
    vatMode: draft.vatMode,
    language: draft.language,
    discountType: discountValue > 0 ? draft.discountType : null,
    discountValue,
    paymentTerms: draft.paymentTerms,
    deliveryTerms: draft.deliveryTerms,
    note: draft.note,
    items: evaluation.inputs.map(({ index, line }) => {
      const item = draft.items[index]!;
      return {
        productId: item.productId,
        name: item.name.trim(),
        unit: item.unit.trim(),
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountType: line.discount.value > 0 ? line.discount.type : null,
        discountValue: line.discount.value,
      };
    }),
  };
}

/** Maps a server field like "items.2.name" to the index of the draft line (blank rows were not sent). */
export function draftLineIndex(evaluation: Evaluation, sentIndex: number): number | undefined {
  return evaluation.inputs[sentIndex]?.index;
}
