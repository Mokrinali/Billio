// Shapes of the JSON the server returns. Money is in minor units.
import type { Currency } from './money.ts';
import type { ImageKind, InvoiceTemplate, Language, TermKind, VatMode } from './constants.ts';
import type { ProductInput } from './products.ts';
import type { DiscountType } from './invoiceMath.ts';
import type { DisplayStatus } from './invoiceStatus.ts';

export interface CompanyListItem {
  id: number;
  name: string;
}

export interface CompanyDto {
  id: number;
  name: string;
  taxId: string;
  address: string;
  phone: string;
  website: string;
  email: string;
  logoUrl: string | null;
  signatureUrl: string | null;
  stampUrl: string | null;
  autoInsertSignature: boolean;
  invoiceTemplate: InvoiceTemplate;
  accentColor: string;
  /** Show a QR code with the payment details on the invoice. */
  qrEnabled: boolean;
  defaultCurrency: Currency;
  defaultVatMode: VatMode;
  defaultLanguage: Language;
  defaultPaymentTermId: number | null;
}

/** Fields of a company that can be changed one by one. */
export type CompanyPatch = Partial<
  Omit<CompanyDto, 'id' | 'logoUrl' | 'signatureUrl' | 'stampUrl'>
>;

export interface BankAccountDto {
  id: number;
  companyId: number;
  bankName: string;
  bankCode: string;
  iban: string;
  currency: Currency;
  isDefault: boolean;
}

export interface NumberingDto {
  prefix: string;
  nextNumber: number;
  digits: number;
  yearlyReset: boolean;
  /** Next number as it will appear on the next invoice. */
  preview: string;
}

export interface TermTemplateDto {
  id: number;
  kind: TermKind;
  title: string;
  text: string;
}

export interface CustomerDto {
  id: number;
  companyId: number;
  name: string;
  taxId: string;
  address: string;
  phone: string;
  email: string;
  contactPerson: string;
  note: string;
  archived: boolean;
  /** Invoices issued to this customer (deleted ones included, since they keep the customer). */
  invoiceCount: number;
}

export interface CustomerInput {
  name: string;
  taxId: string;
  address: string;
  phone: string;
  email: string;
  contactPerson: string;
  note: string;
}

/** Answer when another customer of the company already has the same tax ID (HTTP 409). */
export interface DuplicateTaxIdBody extends ApiErrorBody {
  duplicate: { id: number; name: string; archived: boolean };
}

export interface ProductDto {
  id: number;
  companyId: number;
  name: string;
  unit: string;
  /** Minor units */
  price: number;
  currency: Currency;
  vatMode: VatMode;
  note: string;
  archived: boolean;
  /** Invoice and quote lines that use this product. */
  usageCount: number;
}

export interface SheetDto {
  headers: string[];
  rows: { row: number; cells: (string | number | null)[] }[];
}

export interface ImportResultRow {
  /** Row number in the Excel file */
  row: number;
  status: 'create' | 'update' | 'unchanged' | 'error';
  errors?: string[];
  value?: ProductInput;
  productId?: number;
}

export interface ProductImportResult {
  rows: ImportResultRow[];
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
  /** False for a preview (dry run). */
  saved: boolean;
}

export type InvoiceStatus = 'DRAFT' | 'SENT' | 'PAID';

export interface InvoiceItemInput {
  productId: number | null;
  name: string;
  unit: string;
  /** Thousandths */
  quantity: number;
  /** Minor units */
  unitPrice: number;
  discountType: DiscountType | null;
  /** Basis points for PERCENT, minor units for AMOUNT */
  discountValue: number;
}

export interface InvoiceItemDto extends InvoiceItemInput {
  id: number;
  position: number;
  lineTotal: number;
}

/** What the invoice form sends. Totals are always computed by the server. */
export interface InvoiceInput {
  /** DRAFT: may be incomplete. SENT: complete invoice. */
  status: 'DRAFT' | 'SENT';
  /** Null: assign the next number automatically when saving. */
  number: string | null;
  /** YYYY-MM-DD */
  date: string;
  dueDate: string | null;
  customerId: number | null;
  bankAccountId: number | null;
  currency: Currency;
  vatMode: VatMode;
  language: Language;
  discountType: DiscountType | null;
  discountValue: number;
  paymentTerms: string;
  deliveryTerms: string;
  note: string;
  items: InvoiceItemInput[];
}

export interface InvoiceDto extends Omit<InvoiceInput, 'number' | 'items' | 'status'> {
  id: number;
  companyId: number;
  number: string;
  status: InvoiceStatus;
  customerName: string;
  customerTaxId: string;
  customerAddress: string;
  bankName: string;
  bankCode: string;
  iban: string;
  vatRateBp: number;
  subtotal: number;
  discountTotal: number;
  netTotal: number;
  vatTotal: number;
  total: number;
  items: InvoiceItemDto[];
  /** Sum of recorded payments */
  paid: number;
  /** Status as shown, including "overdue" (computed for today). */
  displayStatus: DisplayStatus;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceListItem {
  id: number;
  number: string;
  date: string;
  dueDate: string | null;
  customerId: number | null;
  customerName: string;
  currency: Currency;
  total: number;
  paid: number;
  remaining: number;
  status: InvoiceStatus;
  displayStatus: DisplayStatus;
}

/** Amounts per currency are kept apart: lari and dollars are never added together. */
export interface SummaryBucket {
  count: number;
  totals: Partial<Record<Currency, number>>;
}

export interface InvoiceSummary {
  issuedThisMonth: SummaryBucket;
  outstanding: SummaryBucket;
  overdue: SummaryBucket;
}

export interface PaymentDto {
  id: number;
  invoiceId: number;
  date: string;
  amount: number;
  note: string;
}

export interface PaymentInput {
  date: string;
  amount: number;
  note?: string;
}

export type InvoiceSortKey = 'number' | 'date' | 'customer' | 'total' | 'status';

export interface TermTemplateInput {
  kind: TermKind;
  title: string;
  text: string;
}

export interface AppSettingsDto {
  activeCompanyId: number | null;
}

export interface ApiErrorBody {
  error: string;
  field?: string;
}

export type { ImageKind };
