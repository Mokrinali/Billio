// Products and services: units, and parsing of values typed by people (forms and Excel files).
import { CURRENCIES, VAT_MODES, type VatMode } from './constants.ts';
import { parseMoney, type Currency } from './money.ts';

/** Units offered in the dropdown. Any other text is allowed too. */
export const PRODUCT_UNITS = ['ცალი', 'კგ', 'მ', 'მ²', 'მ³', 'ლ', 'საათი', 'სერვისი'] as const;

export const VAT_MODE_LABEL: Record<VatMode, string> = {
  INCLUDED: 'ფასი მოიცავს დღგ-ს',
  ADDED: 'დღგ ემატება ფასს',
  NONE: 'დღგ-ს არგადამხდელი',
};

export const PRODUCT_LIMITS = {
  nameMaxLength: 200,
  unitMaxLength: 30,
  noteMaxLength: 2000,
  /** 21,474,836.47 in minor units: what the database column holds (MAX_STORED_VALUE). */
  maxPrice: 2_147_483_647,
  maxImportRows: 5000,
} as const;

export interface ProductInput {
  name: string;
  unit: string;
  /** Minor units */
  price: number;
  currency: Currency;
  vatMode: VatMode;
  note: string;
}

/** A cell as read from Excel: text, number, or empty. */
export type CellValue = string | number | null;

/** One import row, with each field taken from the column the user mapped to it. */
export interface ProductImportRaw {
  name?: CellValue;
  unit?: CellValue;
  price?: CellValue;
  currency?: CellValue;
  vatMode?: CellValue;
  note?: CellValue;
}

export const IMPORT_FIELDS = ['name', 'unit', 'price', 'currency', 'vatMode', 'note'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABEL: Record<ImportField, string> = {
  name: 'დასახელება',
  unit: 'ერთეული',
  price: 'ფასი',
  currency: 'ვალუტა',
  vatMode: 'დღგ',
  note: 'შენიშვნა',
};

const text = (value: CellValue | undefined): string => (value === null || value === undefined ? '' : String(value).trim());

/**
 * Price from a form or a cell, in minor units.
 * Accepts 900, 900.5, "900.50", "7,200.00", "900,50" (comma as decimal mark), "1 200", "900 ₾".
 * Returns null when empty, "invalid" when it cannot be read.
 */
export function parsePrice(value: CellValue | undefined): number | null | 'invalid' {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return 'invalid';
    // 1.005 × 100 is 100.49999… in floating point; trimming the noise first rounds it to 101 as people expect.
    const minor = Math.round(Number((value * 100).toFixed(6)));
    return minor > PRODUCT_LIMITS.maxPrice ? 'invalid' : minor;
  }
  let cleaned = value.replace(/[\s ₾$€]/g, '').replace(/(ლარი|ლ\.|gel|usd|eur)$/i, '');
  if (cleaned === '') return null;
  if (/^\d+,\d{1,2}$/.test(cleaned)) cleaned = cleaned.replace(',', '.');
  // Any other comma must be a thousands separator in groups of three: "7,200.00", not "9,99,9".
  else if (cleaned.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(cleaned)) return 'invalid';
  const minor = parseMoney(cleaned);
  if (minor === null || minor < 0 || minor > PRODUCT_LIMITS.maxPrice) return 'invalid';
  return minor;
}

const CURRENCY_ALIASES: Record<string, Currency> = {
  gel: 'GEL',
  '₾': 'GEL',
  ლარი: 'GEL',
  'ლ.': 'GEL',
  usd: 'USD',
  $: 'USD',
  დოლარი: 'USD',
  eur: 'EUR',
  '€': 'EUR',
  ევრო: 'EUR',
};

/** "GEL", "₾", "ლარი" -> "GEL". Null when empty, "invalid" when unknown. */
export function parseCurrency(value: CellValue | undefined): Currency | null | 'invalid' {
  const raw = text(value).toLowerCase();
  if (raw === '') return null;
  return CURRENCY_ALIASES[raw] ?? 'invalid';
}

/** Codes, the full Georgian labels, and short forms people type. */
export function parseVatMode(value: CellValue | undefined): VatMode | null | 'invalid' {
  const raw = text(value).toLowerCase().replace(/\s+/g, ' ');
  if (raw === '') return null;
  const upper = raw.toUpperCase();
  if ((VAT_MODES as readonly string[]).includes(upper)) return upper as VatMode;
  for (const mode of VAT_MODES) {
    if (VAT_MODE_LABEL[mode].toLowerCase() === raw) return mode;
  }
  if (/არგადამხდელი|გარეშე|^არა$|^no$|^none$|^0%?$/.test(raw)) return 'NONE';
  // "does not include VAT" contains the word "includes": it must not be read as INCLUDED. Without
  // VAT in the price, VAT is either added or not paid at all; that is for the user to say.
  if (/არ\s*მოიცავს|not\s*included|excluding|excl\.?/.test(raw)) return 'invalid';
  if (/ემატება|^\+|added/.test(raw)) return 'ADDED';
  if (/მოიცავს|ჩათვლით|included|^კი$|^yes$|^18%?$/.test(raw)) return 'INCLUDED';
  return 'invalid';
}

export type ParsedRow = { ok: true; value: ProductInput } | { ok: false; errors: string[] };

/**
 * Turns one raw import row into a product, or lists what is wrong with it.
 * Empty currency and VAT mode take the company defaults.
 */
export function parseProductRow(raw: ProductImportRaw, defaults: { currency: Currency; vatMode: VatMode }): ParsedRow {
  const errors: string[] = [];

  const name = text(raw.name).replace(/\s+/g, ' ');
  if (name === '') errors.push('დასახელება ცარიელია');
  else if (name.length > PRODUCT_LIMITS.nameMaxLength) errors.push(`დასახელება ${PRODUCT_LIMITS.nameMaxLength} სიმბოლოზე გრძელია`);

  const unit = text(raw.unit);
  if (unit.length > PRODUCT_LIMITS.unitMaxLength) errors.push(`ერთეული ${PRODUCT_LIMITS.unitMaxLength} სიმბოლოზე გრძელია`);

  const price = parsePrice(raw.price);
  if (price === null) errors.push('ფასი ცარიელია');
  else if (price === 'invalid') errors.push(`ფასი ვერ წავიკითხე: „${text(raw.price)}“`);

  const currency = parseCurrency(raw.currency);
  if (currency === 'invalid') errors.push(`უცნობი ვალუტა: „${text(raw.currency)}“ (GEL, USD ან EUR)`);

  const vatMode = parseVatMode(raw.vatMode);
  if (vatMode === 'invalid') errors.push(`უცნობი დღგ-ს რეჟიმი: „${text(raw.vatMode)}“`);

  const note = text(raw.note);
  if (note.length > PRODUCT_LIMITS.noteMaxLength) errors.push(`შენიშვნა ${PRODUCT_LIMITS.noteMaxLength} სიმბოლოზე გრძელია`);

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      unit,
      price: price as number,
      currency: (currency as Currency | null) ?? defaults.currency,
      vatMode: (vatMode as VatMode | null) ?? defaults.vatMode,
      note,
    },
  };
}

/** Guesses which file column holds which field, from the header texts. */
export function guessImportMapping(headers: string[]): Partial<Record<ImportField, number>> {
  const patterns: Record<ImportField, RegExp> = {
    name: /დასახელება|სახელი|პროდუქტ|სერვის|name|product|item|description/i,
    unit: /ერთეული|ერთ\.|unit/i,
    price: /ფასი|თანხა|price|amount|cost/i,
    currency: /ვალუტა|currency/i,
    vatMode: /დღგ|vat|tax/i,
    note: /შენიშვნა|კომენტარი|note|comment/i,
  };
  const mapping: Partial<Record<ImportField, number>> = {};
  const used = new Set<number>();
  // Price first: "ერთეულის ფასი" / "Unit price" is a price column, not the unit.
  const order: ImportField[] = ['name', 'price', ...IMPORT_FIELDS.filter((field) => field !== 'name' && field !== 'price')];
  for (const field of order) {
    const index = headers.findIndex((header, i) => !used.has(i) && patterns[field].test(header));
    if (index >= 0) {
      mapping[field] = index;
      used.add(index);
    }
  }
  return mapping;
}

export { CURRENCIES };
