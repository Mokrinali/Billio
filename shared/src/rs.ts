// RS.ge (revenue service) documents made from invoices: waybills and tax documents.
// Amounts from and to RS are lari; Billio stores them in tetri like every other amount.

export const RS_KINDS = ['WAYBILL', 'TAX_DOCUMENT'] as const;
export type RsKind = (typeof RS_KINDS)[number];

export const RS_KIND_LABEL: Record<RsKind, string> = {
  WAYBILL: 'ზედნადები',
  TAX_DOCUMENT: 'საგადასახადო დოკუმენტი',
};

/** The two document types Billio issues. Both services use the same numbers for them. */
export const RS_DOC_TYPES = [2, 3] as const;
export type RsDocType = (typeof RS_DOC_TYPES)[number];

export const RS_DOC_TYPE_LABEL: Record<number, string> = {
  1: 'შიდა გადაზიდვა',
  2: 'ტრანსპორტირებით',
  3: 'ტრანსპორტირების გარეშე',
  4: 'დისტრიბუცია',
  5: 'უკან დაბრუნება',
  6: 'ქვე-ზედნადები',
  7: 'საცალო',
  8: 'საბითუმო',
  9: 'იმპორტი',
  10: 'ექსპორტი',
  11: 'მომსახურება',
};

/**
 * Units of measure, as RS lists them. `waybill: false`: the waybill service does not know the unit;
 * a waybill sends it as "other" (99) with the name written out.
 */
export const RS_UNITS = [
  { id: 1, label: 'ცალი', waybill: true },
  { id: 2, label: 'კგ', waybill: true },
  { id: 3, label: 'გრამი', waybill: true },
  { id: 4, label: 'ლიტრი', waybill: true },
  { id: 5, label: 'ტონა', waybill: true },
  { id: 7, label: 'სანტიმეტრი', waybill: true },
  { id: 8, label: 'მეტრი', waybill: true },
  { id: 9, label: 'კილომეტრი', waybill: true },
  { id: 10, label: 'კვ.სმ', waybill: true },
  { id: 11, label: 'კვ.მ', waybill: true },
  { id: 12, label: 'მ³', waybill: true },
  { id: 13, label: 'მილილიტრი', waybill: true },
  { id: 14, label: 'შეკვრა', waybill: true },
  { id: 15, label: 'აბი', waybill: false },
  { id: 16, label: 'მომსახურება', waybill: false },
  { id: 17, label: 'წყვილი', waybill: false },
  { id: 18, label: 'კომპლექტი', waybill: false },
  { id: 19, label: 'კვ/სთ', waybill: false },
  { id: 99, label: 'სხვა', waybill: true },
] as const;

export const RS_UNIT_OTHER = 99;

export function rsUnitLabel(id: number | null | undefined): string {
  return RS_UNITS.find((unit) => unit.id === id)?.label ?? '';
}

const UNIT_ALIASES: Record<string, number> = {
  ცალი: 1,
  ც: 1,
  'ც.': 1,
  pcs: 1,
  pc: 1,
  კგ: 2,
  'კგ.': 2,
  kg: 2,
  კილოგრამი: 2,
  გრ: 3,
  'გრ.': 3,
  გრამი: 3,
  g: 3,
  ლ: 4,
  'ლ.': 4,
  ლიტრი: 4,
  l: 4,
  ტონა: 5,
  ტ: 5,
  t: 5,
  სმ: 7,
  სანტიმეტრი: 7,
  cm: 7,
  მ: 8,
  'მ.': 8,
  მეტრი: 8,
  m: 8,
  კმ: 9,
  კილომეტრი: 9,
  km: 9,
  'კვ.სმ': 10,
  სმ2: 10,
  'სმ²': 10,
  'კვ.მ': 11,
  მ2: 11,
  'მ²': 11,
  m2: 11,
  'მ³': 12,
  მ3: 12,
  m3: 12,
  'კუბ.მ': 12,
  მლ: 13,
  მილილიტრი: 13,
  ml: 13,
  შეკვრა: 14,
  აბი: 15,
  მომსახურება: 16,
  სერვისი: 16,
  საათი: 16,
  წყვილი: 17,
  კომპლექტი: 18,
  'კვტ/სთ': 19,
  'კვ/სთ': 19,
};

/** The RS unit for a unit typed in Billio ("ცალი", "კგ", "მ²"…); null when it cannot be told. */
export function guessRsUnit(unit: string): number | null {
  const key = unit.trim().toLocaleLowerCase('ka').replace(/\s+/g, '');
  if (key === '') return null;
  return UNIT_ALIASES[key] ?? null;
}

/** Waybill statuses (RS numbers). */
export const WAYBILL_STATUS_LABEL: Record<number, string> = {
  0: 'შენახული',
  1: 'აქტიური',
  2: 'დასრულებული',
  8: 'გადამზიდავთან გადაგზავნილი',
  [-1]: 'წაშლილი',
  [-2]: 'გაუქმებული',
};

/** Tax document statuses: the seller's side (SELLER_ACTION). */
export const TAX_DOC_STATUS_LABEL: Record<number, string> = {
  [-1]: 'წაშლილი',
  0: 'შენახული',
  1: 'აქტიური',
  2: 'გაუქმების მოთხოვნა',
  3: 'დაკორექტირებული',
};

export function rsStatusLabel(kind: RsKind, status: number): string {
  return (kind === 'WAYBILL' ? WAYBILL_STATUS_LABEL : TAX_DOC_STATUS_LABEL)[status] ?? String(status);
}

/** A document in this status no longer carries goods: its quantities are free for another one. */
export function rsDocumentVoid(status: number): boolean {
  return status === -1 || status === -2;
}

/** How the goods travel. CAR: a car with a driver; OTHER: described in words (rail, courier…). */
export const RS_TRANSPORT_MODES = ['CAR', 'OTHER'] as const;
export type RsTransportMode = (typeof RS_TRANSPORT_MODES)[number];

/** The longest period one list request may cover. */
export const RS_LIST_MAX_DAYS = 92;

// ---------- Shapes of the JSON exchanged with the Billio server ----------

export interface RsDriverDto {
  id: number;
  tin: string;
  name: string;
  foreign: boolean;
  carNumber: string;
}

/** One invoice line as offered for a new RS document. */
export interface RsDraftLine {
  invoiceItemId: number;
  name: string;
  /** Billio's unit text, and the RS unit chosen for it (null: not set and not recognised). */
  unit: string;
  rsUnitId: number | null;
  /** Thousandths: on the invoice, and not yet on another (non-cancelled) document of this kind. */
  quantity: number;
  remaining: number;
  /** Lari per unit with VAT and every discount applied, at most 4 decimals. */
  unitPriceGel: number;
}

/** Everything the "new RS document" form needs, prefilled from the invoice. */
export interface RsDraftDto {
  kind: RsKind;
  invoice: { id: number; number: string; date: string; currency: string };
  buyerTin: string;
  buyerName: string;
  /** The buyer's tax ID is not a Georgian one (11 or 9 digits). */
  foreignBuyer: boolean;
  startAddress: string;
  /** Addresses used for this customer before, most recent first; the invoice address is included. */
  addresses: string[];
  drivers: RsDriverDto[];
  cars: string[];
  /** Lari per unit of the invoice currency × 10000 (10000 for lari). Null when the rate is not known. */
  rate: number | null;
  /** The NBG date the rate is for (YYYY-MM-DD); null for lari. */
  rateDate: string | null;
  lines: RsDraftLine[];
}

export interface RsCreateInput {
  kind: RsKind;
  type: RsDocType;
  lines: { invoiceItemId: number; quantity: number; rsUnitId: number }[];
  startAddress: string;
  endAddress: string;
  transportMode: RsTransportMode;
  driverTin: string;
  driverName: string;
  driverForeign: boolean;
  carNumber: string;
  /** Used when transportMode is OTHER. */
  transportText: string;
  /** Tetri */
  transportCost: number;
  /** 1 buyer, 2 seller */
  transportCostPayer: 1 | 2;
  /** Lari per unit of the invoice currency × 10000. */
  rate: number;
  comment: string;
}

/** A document's goods line as RS has it. */
export interface RsGoodsDto {
  name: string;
  unitId: number;
  unitText: string;
  /** Thousandths */
  quantity: number;
  /** Lari per unit */
  price: number;
  /** Tetri */
  amount: number;
  barcode: string;
}

/** A document as RS has it right now. */
export interface RsRemoteDocumentDto {
  kind: RsKind;
  rsId: number;
  number: string;
  status: number;
  statusText: string;
  type: number;
  sellerTin: string;
  sellerName: string;
  buyerTin: string;
  buyerName: string;
  startAddress: string;
  endAddress: string;
  driverTin: string;
  driverName: string;
  carNumber: string;
  transportText: string;
  /** Tetri */
  transportCost: number;
  /** Tetri */
  amount: number;
  comment: string;
  /** Local date-times, "2026-12-09T14:05:00", or null. */
  createDate: string | null;
  activateDate: string | null;
  beginDate: string | null;
  closeDate: string | null;
  /** Received documents: confirmed by us (the buyer). */
  confirmed: boolean;
  goods: RsGoodsDto[];
  /** Made from a Billio invoice. */
  invoice: { id: number; number: string } | null;
}

/** A row of an RS document list. */
export interface RsListItemDto {
  kind: RsKind;
  rsId: number;
  number: string;
  status: number;
  statusText: string;
  type: number;
  /** The other side: the buyer of an issued document, the seller of a received one. */
  partnerTin: string;
  partnerName: string;
  /** Tetri */
  amount: number;
  createDate: string | null;
  activateDate: string | null;
  endAddress: string;
  carNumber: string;
  confirmed: boolean;
  invoice: { id: number; number: string } | null;
}

/** An RS document made from an invoice (Billio's own record of it). */
export interface RsDocumentDto {
  id: number;
  invoiceId: number | null;
  kind: RsKind;
  rsId: number;
  number: string;
  status: number;
  statusText: string;
  type: number;
  /** Tetri */
  amount: number;
  beginDate: string | null;
  createdAt: string;
}

export type RsSide = 'issued' | 'received';

/** Answer when RS wants the SMS code first (HTTP 428). */
export interface RsPinRequiredBody {
  error: string;
  rsPinRequired: true;
  maskedMobile: string;
}

/** What the "check RS access" button reports. */
export interface RsCheckDto {
  waybill: { ok: boolean; message: string } | null;
  taxDocument: { ok: boolean; message: string } | null;
}
