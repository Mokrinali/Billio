// Money is always an integer number of minor units (tetri, cents). Never a float.

export type Currency = 'GEL' | 'USD' | 'EUR';

export const CURRENCY_SYMBOL: Record<Currency, string> = {
  GEL: '₾',
  USD: '$',
  EUR: '€',
};

/** 720000 -> "7,200.00" */
export function formatMinor(minor: number): string {
  if (!Number.isInteger(minor)) {
    throw new Error(`Money must be an integer number of minor units, got ${minor}`);
  }
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.trunc(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (abs % 100).toString().padStart(2, '0');
  return `${sign}${whole}.${fraction}`;
}

/** 720000, "GEL" -> "7,200.00 ₾" */
export function formatMoney(minor: number, currency: Currency): string {
  return `${formatMinor(minor)} ${CURRENCY_SYMBOL[currency]}`;
}

/** "7,200.5" -> 720050. Returns null when the text is not a valid amount. */
export function parseMoney(input: string): number | null {
  const cleaned = input.replace(/[\s,]/g, '');
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const [, sign, whole, fraction = ''] = match;
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) return null;
  return sign === '-' && minor !== 0 ? -minor : minor;
}
