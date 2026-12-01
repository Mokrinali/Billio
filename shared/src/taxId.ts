// Georgian identification codes: 9 digits for a legal entity, 11 digits for a person (personal number).

/** Removes spaces, which people often type when copying a code. */
export function normalizeTaxId(input: string): string {
  return input.replace(/\s+/g, '');
}

export type TaxIdKind = 'legal' | 'person';

export function taxIdKind(input: string): TaxIdKind | null {
  const code = normalizeTaxId(input);
  if (/^\d{9}$/.test(code)) return 'legal';
  if (/^\d{11}$/.test(code)) return 'person';
  return null;
}

/** Returns a message for the user, or null when the code is valid. */
export function taxIdError(input: string): string | null {
  const code = normalizeTaxId(input);
  if (code === '') return 'საიდენტიფიკაციო კოდი სავალდებულოა';
  if (!/^\d+$/.test(code)) return 'კოდი უნდა შეიცავდეს მხოლოდ ციფრებს';
  if (code.length !== 9 && code.length !== 11) {
    return `კოდი უნდა იყოს 9 ციფრი (იურიდიული პირი) ან 11 ციფრი (ფიზიკური პირი). ახლა არის ${code.length}.`;
  }
  return null;
}
