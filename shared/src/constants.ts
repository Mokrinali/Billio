// Allowed values shared by the server (validation) and the client (dropdowns).

export const CURRENCIES = ['GEL', 'USD', 'EUR'] as const;
export const VAT_MODES = ['INCLUDED', 'ADDED', 'NONE'] as const;
export const LANGUAGES = ['KA', 'EN', 'BILINGUAL'] as const;
export const INVOICE_TEMPLATES = ['classic', 'minimal', 'color'] as const;
export const IMAGE_KINDS = ['logo', 'signature', 'stamp'] as const;
export const TERM_KINDS = ['PAYMENT', 'DELIVERY'] as const;

export type VatMode = (typeof VAT_MODES)[number];
export type Language = (typeof LANGUAGES)[number];
export type InvoiceTemplate = (typeof INVOICE_TEMPLATES)[number];
export type ImageKind = (typeof IMAGE_KINDS)[number];
export type TermKind = (typeof TERM_KINDS)[number];

/** Payment term templates every new company starts with. */
export const DEFAULT_PAYMENT_TERMS = [
  { title: '100% ავანსი', text: 'გადახდა ხორციელდება 100% ავანსით.' },
  { title: '50% ავანსი / 50% მიწოდებისას', text: '50% ავანსად, დარჩენილი 50% მიწოდებისას.' },
  { title: 'გადახდა 10 დღეში', text: 'გადახდა ხორციელდება ინვოისის გამოწერიდან 10 დღის განმავლობაში.' },
] as const;

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export const DEFAULT_ACCENT_COLOR = '#0F6B5C';
