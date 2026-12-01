// Georgian labels for values stored in English codes.
import type { Currency, InvoiceTemplate, Language, VatMode } from '@billio/shared';

export const CURRENCY_LABEL: Record<Currency, string> = {
  GEL: '₾ ლარი',
  USD: '$ დოლარი',
  EUR: '€ ევრო',
};

export const VAT_MODE_LABEL: Record<VatMode, string> = {
  INCLUDED: 'ფასი მოიცავს დღგ-ს',
  ADDED: 'დღგ ემატება ფასს',
  NONE: 'დღგ-ს არგადამხდელი',
};

export const LANGUAGE_LABEL: Record<Language, string> = {
  KA: 'ქართული',
  EN: 'ინგლისური',
  BILINGUAL: 'ორენოვანი',
};

export const TEMPLATE_LABEL: Record<InvoiceTemplate, string> = {
  classic: 'კლასიკური',
  minimal: 'მინიმალისტური',
  color: 'ფერადი სათაურით',
};

export function options<T extends string>(labels: Record<T, string>) {
  return (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
}
