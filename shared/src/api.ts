// Shapes of the JSON the server returns. Money is in minor units.
import type { Currency } from './money.ts';
import type { ImageKind, InvoiceTemplate, Language, TermKind, VatMode } from './constants.ts';
import type { ProductInput } from './products.ts';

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

export interface AppSettingsDto {
  activeCompanyId: number | null;
}

export interface ApiErrorBody {
  error: string;
  field?: string;
}

export type { ImageKind };
