// Quotes (commercial offers) and acceptance acts.

export const DOC_TYPES = ['INVOICE', 'QUOTE', 'ACT'] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  INVOICE: 'ინვოისი',
  QUOTE: 'კომერციული წინადადება',
  ACT: 'მიღება-ჩაბარების აქტი',
};

/** Prefix a new company starts with for each document type. */
export const DEFAULT_PREFIX: Record<DocType, string> = {
  INVOICE: 'INV-',
  QUOTE: 'QT-',
  ACT: 'ACT-',
};

/** Words in braces are replaced when an act is created. */
export const ACT_TEMPLATE_TOKENS = {
  '{გამყიდველი}': 'კომპანიის სახელი',
  '{მყიდველი}': 'მყიდველის სახელი',
  '{ინვოისი}': 'ინვოისის ნომერი',
  '{ინვოისის_თარიღი}': 'ინვოისის თარიღი',
  '{თანხა}': 'ჯამი ვალუტით',
} as const;

export const DEFAULT_ACT_TEMPLATE =
  '{გამყიდველი} (შემდგომში „შემსრულებელი“) და {მყიდველი} (შემდგომში „დამკვეთი“) ადასტურებენ, რომ ინვოისის № {ინვოისი} ({ინვოისის_თარიღი}) საფუძველზე შემსრულებელმა მიაწოდა, ხოლო დამკვეთმა მიიღო ქვემოთ ჩამოთვლილი საქონელი/მომსახურება სრულად და ჯეროვნად, ჯამური ღირებულებით {თანხა}.\n' +
  'მხარეებს ერთმანეთის მიმართ პრეტენზია არ გააჩნიათ.';

export interface ActTemplateValues {
  seller: string;
  buyer: string;
  invoiceNumber: string;
  /** dd.mm.yyyy */
  invoiceDate: string;
  /** e.g. "7,200.00 ₾" */
  total: string;
}

/** Fills the act template; an empty template uses the default one. */
export function fillActTemplate(template: string, values: ActTemplateValues): string {
  const text = template.trim() === '' ? DEFAULT_ACT_TEMPLATE : template;
  return text
    .replaceAll('{გამყიდველი}', values.seller)
    .replaceAll('{მყიდველი}', values.buyer)
    .replaceAll('{ინვოისი}', values.invoiceNumber)
    .replaceAll('{ინვოისის_თარიღი}', values.invoiceDate)
    .replaceAll('{თანხა}', values.total);
}
