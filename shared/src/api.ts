// Shapes of the JSON the server returns. Money is in minor units.
import type { Currency } from './money.ts';
import type { ImageKind, InvoiceTemplate, Language, TermKind, VatMode } from './constants.ts';
import type { ProductInput } from './products.ts';
import type { DiscountType } from './invoiceMath.ts';
import type { DisplayStatus } from './invoiceStatus.ts';
import type { EmailKind, EmailLanguage, EmailTemplateText } from './email.ts';
import type { ChangelogEntry } from './changelog.ts';

export interface CompanyListItem {
  id: number;
  name: string;
  /** RS access is filled in: the RS menu and buttons are shown for this company. */
  rsEnabled: boolean;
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
  /** Text of new acceptance acts; empty means the standard text. */
  actTextTemplate: string;
  defaultCurrency: Currency;
  defaultVatMode: VatMode;
  defaultLanguage: Language;
  defaultPaymentTermId: number | null;
  /** Outgoing mail server. The password itself never leaves the server. */
  smtpHost: string;
  smtpPort: number | null;
  smtpUser: string;
  smtpFromName: string;
  smtpPasswordSet: boolean;
  /** RS login (for tax documents). The passwords never leave the server. */
  rsUser: string;
  rsPasswordSet: boolean;
  /** RS service user (for waybills). */
  rsServiceUser: string;
  rsServicePasswordSet: boolean;
  /** Where goods leave from: the start address of every RS document. */
  rsStartAddress: string;
  /** Waybills can be issued (service user and password are set). */
  rsWaybillEnabled: boolean;
  /** Tax documents can be issued (login and password are set). */
  rsTaxDocumentEnabled: boolean;
}

/** Fields of a company that can be changed one by one. */
export type CompanyPatch = Partial<
  Omit<
    CompanyDto,
    | 'id'
    | 'logoUrl'
    | 'signatureUrl'
    | 'stampUrl'
    | 'smtpPasswordSet'
    | 'rsPasswordSet'
    | 'rsServicePasswordSet'
    | 'rsWaybillEnabled'
    | 'rsTaxDocumentEnabled'
  > & {
    /** Stored encrypted; an empty string removes it. */
    smtpPassword: string;
    rsPassword: string;
    rsServicePassword: string;
  }
>;

export interface BankAccountDto {
  id: number;
  companyId: number;
  bankName: string;
  bankCode: string;
  iban: string;
  currency: Currency;
  isDefault: boolean;
  /**
   * The bank's own payment link for this account (e.g. TBC's "QR transfer" link). When set, the
   * invoice's QR code opens it, so the customer pays from their bank app; empty: the QR holds text.
   */
  paymentLink: string;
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
  /** RS unit of measure set for this product; null: guessed from `unit` (see guessRsUnit). */
  rsUnitId: number | null;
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
  /** The quote this invoice was created from. */
  quote: { id: number; number: string } | null;
  /** The acceptance act made from this invoice. */
  act: { id: number; number: string } | null;
  /** When the invoice was last emailed (ISO date-time), or null. */
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the quote form sends: the invoice fields, with "valid until" instead of status and due date. */
export interface QuoteInput extends Omit<InvoiceInput, 'status' | 'dueDate'> {
  validUntil: string | null;
}

export interface QuoteDto
  extends Omit<InvoiceDto, 'status' | 'dueDate' | 'paid' | 'displayStatus' | 'quote' | 'act' | 'sentAt'> {
  validUntil: string | null;
  /** "Valid until" has passed. */
  expired: boolean;
  /** The invoice created from this quote, if any. */
  invoice: { id: number; number: string } | null;
}

export interface QuoteListItem {
  id: number;
  number: string;
  date: string;
  validUntil: string | null;
  expired: boolean;
  customerName: string;
  currency: Currency;
  total: number;
  invoice: { id: number; number: string } | null;
}

export interface ActDto {
  id: number;
  companyId: number;
  number: string;
  date: string;
  text: string;
  invoice: {
    id: number;
    number: string;
    date: string;
    customerName: string;
    currency: Currency;
    total: number;
  };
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

export interface EmailTemplateDto extends EmailTemplateText {
  kind: EmailKind;
  language: EmailLanguage;
  /** Not changed by the user: the standard text. */
  isDefault: boolean;
}

/** A ready email, shown for editing before it is sent. */
export interface EmailDraftDto {
  kind: EmailKind;
  language: EmailLanguage;
  /** The customer's address, or empty when the customer has none. */
  to: string;
  subject: string;
  body: string;
  attachmentName: string;
}

export interface SendEmailInput {
  kind: EmailKind;
  /** One or more addresses separated by commas. */
  to: string;
  subject: string;
  body: string;
}

export interface EmailLogDto {
  id: number;
  kind: EmailKind;
  recipient: string;
  subject: string;
  /** ISO date-time */
  sentAt: string;
  success: boolean;
  error: string;
}

export interface ReminderItem extends InvoiceListItem {
  /** Last reminder sent successfully (ISO date-time), or null. */
  lastReminderAt: string | null;
}

export interface RemindersDto {
  dueSoon: ReminderItem[];
  overdue: ReminderItem[];
}

export interface AppSettingsDto {
  activeCompanyId: number | null;
  /** Set when the last automatic backup failed, until one succeeds again. */
  backupWarning: string | null;
}

/** GET /whats-new?version=: what to tell the user after an update (empty: nothing). */
export interface WhatsNewDto {
  version: string;
  entries: ChangelogEntry[];
}

export interface ApiErrorBody {
  error: string;
  field?: string;
}

export type { ImageKind };

// ---------- Backups ----------

export type BackupKind = 'manual' | 'auto' | 'before-restore';

export interface BackupFileDto {
  name: string;
  kind: BackupKind;
  /** Local time, "2026-12-02T08:05:09" */
  createdAt: string;
  /** bytes */
  size: number;
}

export interface BackupStateDto {
  dir: string;
  defaultDir: string;
  lastAutoBackupAt: string | null;
  autoKept: number;
  /** Set when the last automatic backup failed, until one succeeds again. */
  autoWarning: string | null;
  files: BackupFileDto[];
}

export interface RestoreResultDto {
  restoredFrom: string;
  /** Null when the database being replaced was damaged and could not be copied. */
  safetyBackup: string | null;
}

/** An older Billio copy (the zip version) found on this computer. */
export interface OldInstallationDto {
  dir: string;
  /** When its data last changed: local time, "2026-12-02T08:05:09". */
  modifiedAt: string;
}

export interface OldInstallationSearchDto {
  found: OldInstallationDto[];
  /** The search ran out of time before every place was looked at. */
  incomplete: boolean;
}
