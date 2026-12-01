// IBAN normalisation and validation (ISO 13616 mod-97 check).

/** " ge29 nb00..." -> "GE29NB00..." */
export function normalizeIban(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase();
}

const COUNTRY_LENGTH: Record<string, number> = {
  GE: 22,
};

export function isValidIban(input: string): boolean {
  const iban = normalizeIban(input);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;

  const expectedLength = COUNTRY_LENGTH[iban.slice(0, 2)];
  if (expectedLength !== undefined && iban.length !== expectedLength) return false;

  // Move the first four characters to the end, turn letters into numbers (A=10 ... Z=35), check mod 97 = 1.
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const value = char >= 'A' ? (char.charCodeAt(0) - 55).toString() : char;
    for (const digit of value) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }
  return remainder === 1;
}

/** "GE29NB0000000101904917" -> "GE29 NB00 0000 0101 9049 17" */
export function formatIban(input: string): string {
  return normalizeIban(input).replace(/(.{4})(?=.)/g, '$1 ');
}
