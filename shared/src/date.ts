// Dates are shown as dd.mm.yyyy everywhere in the interface.

/** Date -> "10.12.2026" (local time) */
export function formatDate(date: Date): string {
  const day = date.getDate().toString().padStart(2, '0');
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  return `${day}.${month}.${date.getFullYear()}`;
}

/** Date -> "2026-12-10" (local calendar day). This is how dates travel between browser and server. */
export function toIsoDate(date: Date): string {
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** "2026-12-10" -> "10.12.2026" */
export function isoToDisplay(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-');
  return `${day}.${month}.${year}`;
}

/** "10.12.2026" -> "2026-12-10", or null when invalid. */
export function displayToIso(input: string): string | null {
  const date = parseDate(input);
  return date ? toIsoDate(date) : null;
}

/** True for a real calendar day written as YYYY-MM-DD. */
export function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return toIsoDate(date) === value;
}

/** "2026-12-10" plus 10 days -> "2026-12-20" */
export function addDaysIso(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  return toIsoDate(new Date(year!, month! - 1, day! + days));
}

/** Calendar days from `from` to `to`: ("2026-11-28", "2026-12-01") -> 3. */
export function daysBetweenIso(from: string, to: string): number {
  const utc = (iso: string) => {
    const [year, month, day] = iso.split('-').map(Number);
    return Date.UTC(year!, month! - 1, day!);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/**
 * "10.12.2026" -> Date at local midnight. Returns null for invalid or impossible dates.
 * Also accepts "/", "-" or "," as separators and 8 bare digits ("10122026"): a phone's number pad
 * has no dot key.
 */
export function parseDate(input: string): Date | null {
  const trimmed = input.trim();
  const match = /^(\d{1,2})[./,-](\d{1,2})[./,-](\d{4})$/.exec(trimmed) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(trimmed);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date;
}
