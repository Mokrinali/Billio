// Amount in words for invoices: Georgian and English.
// Example: 720000 GEL -> "შვიდი ათას ორასი ლარი და 00 თეთრი".
import type { Currency } from './money.ts';

// ---------- Georgian ----------
// Georgian counts in twenties: 30 = "ოცდაათი" (twenty-and-ten), 99 = "ოთხმოცდაცხრამეტი" (four-twenties-and-nineteen).
// Before a following word the final "ი" drops: "ასი" -> "ას ერთი", "ათასი" -> "ათას ორასი".

const KA_ONES = [
  'ნული', 'ერთი', 'ორი', 'სამი', 'ოთხი', 'ხუთი', 'ექვსი', 'შვიდი', 'რვა', 'ცხრა',
  'ათი', 'თერთმეტი', 'თორმეტი', 'ცამეტი', 'თოთხმეტი', 'თხუთმეტი', 'თექვსმეტი', 'ჩვიდმეტი', 'თვრამეტი', 'ცხრამეტი',
];
const KA_TWENTIES = ['', 'ოც', 'ორმოც', 'სამოც', 'ოთხმოც']; // 20, 40, 60, 80 without the final "ი"
const KA_HUNDREDS = ['', 'ას', 'ორას', 'სამას', 'ოთხას', 'ხუთას', 'ექვსას', 'შვიდას', 'რვაას', 'ცხრაას'];

/** 1..99 */
function kaBelow100(n: number): string {
  if (n < 20) return KA_ONES[n]!;
  const twenties = Math.floor(n / 20);
  const rest = n % 20;
  return rest === 0 ? `${KA_TWENTIES[twenties]}ი` : `${KA_TWENTIES[twenties]}და${KA_ONES[rest]}`;
}

/** 1..999 */
function kaBelow1000(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds === 0) return kaBelow100(rest);
  if (rest === 0) return `${KA_HUNDREDS[hundreds]}ი`;
  return `${KA_HUNDREDS[hundreds]} ${kaBelow100(rest)}`;
}

const KA_SCALES = [
  { value: 1_000_000_000_000, word: 'ტრილიონ' },
  { value: 1_000_000_000, word: 'მილიარდ' },
  { value: 1_000_000, word: 'მილიონ' },
  { value: 1_000, word: 'ათას' },
];

/** Whole number in Georgian words: 7200 -> "შვიდი ათას ორასი". */
export function numberToWordsKa(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Cannot write ${n} in words`);
  if (n === 0) return KA_ONES[0]!;
  const parts: string[] = [];
  let rest = n;
  for (const scale of KA_SCALES) {
    const count = Math.floor(rest / scale.value);
    if (count === 0) continue;
    rest %= scale.value;
    // "ათასი" alone for exactly one thousand; "ერთი მილიონი" for higher scales.
    const multiplier = count === 1 && scale.value === 1_000 ? '' : `${numberToWordsKa(count)} `;
    parts.push(`${multiplier}${scale.word}${rest === 0 ? 'ი' : ''}`);
  }
  if (rest > 0) parts.push(kaBelow1000(rest));
  return parts.join(' ');
}

// ---------- English ----------

const EN_ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function enBelow1000(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (hundreds > 0) parts.push(`${EN_ONES[hundreds]} hundred`);
  if (rest > 0) {
    if (rest < 20) parts.push(EN_ONES[rest]!);
    else parts.push(EN_TENS[Math.floor(rest / 10)]! + (rest % 10 ? `-${EN_ONES[rest % 10]}` : ''));
  }
  return parts.join(' ');
}

const EN_SCALES = [
  { value: 1_000_000_000_000, word: 'trillion' },
  { value: 1_000_000_000, word: 'billion' },
  { value: 1_000_000, word: 'million' },
  { value: 1_000, word: 'thousand' },
];

/** Whole number in English words: 7200 -> "seven thousand two hundred". */
export function numberToWordsEn(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Cannot write ${n} in words`);
  if (n === 0) return EN_ONES[0]!;
  const parts: string[] = [];
  let rest = n;
  for (const scale of EN_SCALES) {
    const count = Math.floor(rest / scale.value);
    if (count === 0) continue;
    rest %= scale.value;
    parts.push(`${enBelow1000(count)} ${scale.word}`);
  }
  if (rest > 0) parts.push(enBelow1000(rest));
  return parts.join(' ');
}

// ---------- Amount with currency ----------

const KA_CURRENCY: Record<Currency, { major: string; minor: string }> = {
  GEL: { major: 'ლარი', minor: 'თეთრი' },
  USD: { major: 'აშშ დოლარი', minor: 'ცენტი' },
  EUR: { major: 'ევრო', minor: 'ცენტი' },
};

const EN_CURRENCY: Record<Currency, { one: string; many: string; minor: string }> = {
  GEL: { one: 'lari', many: 'lari', minor: 'tetri' },
  USD: { one: 'US dollar', many: 'US dollars', minor: 'cents' },
  EUR: { one: 'euro', many: 'euros', minor: 'cents' },
};

function split(minor: number): { whole: number; cents: string } {
  if (!Number.isSafeInteger(minor) || minor < 0) throw new Error(`Cannot write ${minor} in words`);
  return { whole: Math.floor(minor / 100), cents: String(minor % 100).padStart(2, '0') };
}

/** 720000, "GEL" -> "შვიდი ათას ორასი ლარი და 00 თეთრი" */
export function amountInWordsKa(minor: number, currency: Currency): string {
  const { whole, cents } = split(minor);
  const names = KA_CURRENCY[currency];
  return `${numberToWordsKa(whole)} ${names.major} და ${cents} ${names.minor}`;
}

/** 720000, "GEL" -> "Seven thousand two hundred lari and 00 tetri" */
export function amountInWordsEn(minor: number, currency: Currency): string {
  const { whole, cents } = split(minor);
  const names = EN_CURRENCY[currency];
  const words = numberToWordsEn(whole);
  const text = `${words} ${whole === 1 ? names.one : names.many} and ${cents} ${names.minor}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
