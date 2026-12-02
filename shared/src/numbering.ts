// Document numbering: prefix + zero-padded counter, with an optional reset every new year.

export interface NumberingSettings {
  prefix: string;
  nextNumber: number;
  digits: number;
  yearlyReset: boolean;
  /** The year the counter was last set or reset. */
  lastResetYear: number | null;
}

export const NUMBERING_LIMITS = {
  prefixMaxLength: 20,
  minDigits: 1,
  maxDigits: 8,
  maxNumber: 999_999_999,
} as const;

/** Written in the prefix, replaced by the current year when the number is given: "INV-{YYYY}-" -> "INV-2026-". */
export const YEAR_PLACEHOLDER = '{YYYY}';

/** "INV-", 7, 4 -> "INV-0007". Numbers longer than `digits` are not cut. */
export function formatDocNumber(prefix: string, number: number, digits: number, year?: number): string {
  const resolvedPrefix = year === undefined ? prefix : prefix.replaceAll(YEAR_PLACEHOLDER, String(year));
  return resolvedPrefix + String(number).padStart(digits, '0');
}

/** The counter value the next document will get in the given year. */
export function effectiveNextNumber(settings: NumberingSettings, year: number): number {
  if (settings.yearlyReset && settings.lastResetYear !== null && settings.lastResetYear < year) {
    return 1;
  }
  return settings.nextNumber;
}

/** How the next document number will look, e.g. for the preview in settings. */
export function previewNextNumber(settings: NumberingSettings, today: Date): string {
  const year = today.getFullYear();
  return formatDocNumber(settings.prefix, effectiveNextNumber(settings, year), settings.digits, year);
}
