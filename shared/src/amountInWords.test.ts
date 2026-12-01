import { describe, expect, it } from 'vitest';
import { amountInWordsEn, amountInWordsKa, numberToWordsEn, numberToWordsKa } from './amountInWords.ts';

describe('numberToWordsKa', () => {
  it.each([
    [0, 'ნული'],
    [1, 'ერთი'],
    [10, 'ათი'],
    [11, 'თერთმეტი'],
    [19, 'ცხრამეტი'],
    [20, 'ოცი'],
    [21, 'ოცდაერთი'],
    [30, 'ოცდაათი'],
    [35, 'ოცდათხუთმეტი'],
    [40, 'ორმოცი'],
    [55, 'ორმოცდათხუთმეტი'],
    [60, 'სამოცი'],
    [77, 'სამოცდაჩვიდმეტი'],
    [80, 'ოთხმოცი'],
    [99, 'ოთხმოცდაცხრამეტი'],
    [100, 'ასი'],
    [101, 'ას ერთი'],
    [120, 'ას ოცი'],
    [200, 'ორასი'],
    [250, 'ორას ორმოცდაათი'],
    [800, 'რვაასი'],
    [999, 'ცხრაას ოთხმოცდაცხრამეტი'],
    [1000, 'ათასი'],
    [1001, 'ათას ერთი'],
    [1100, 'ათას ასი'],
    [2000, 'ორი ათასი'],
    [2500, 'ორი ათას ხუთასი'],
    [7200, 'შვიდი ათას ორასი'],
    [10000, 'ათი ათასი'],
    [21000, 'ოცდაერთი ათასი'],
    [100000, 'ასი ათასი'],
    [101000, 'ას ერთი ათასი'],
    [999999, 'ცხრაას ოთხმოცდაცხრამეტი ათას ცხრაას ოთხმოცდაცხრამეტი'],
    [1000000, 'ერთი მილიონი'],
    [1000001, 'ერთი მილიონ ერთი'],
    [1500000, 'ერთი მილიონ ხუთასი ათასი'],
    [2000000, 'ორი მილიონი'],
    [1000000000, 'ერთი მილიარდი'],
  ])('%i -> %s', (n, words) => {
    expect(numberToWordsKa(n)).toBe(words);
  });

  it('rejects negative and fractional numbers', () => {
    expect(() => numberToWordsKa(-1)).toThrow();
    expect(() => numberToWordsKa(1.5)).toThrow();
  });
});

describe('amountInWordsKa', () => {
  it.each([
    [0, 'ნული ლარი და 00 თეთრი'],
    [100, 'ერთი ლარი და 00 თეთრი'],
    [1900, 'ცხრამეტი ლარი და 00 თეთრი'],
    [2000, 'ოცი ლარი და 00 თეთრი'],
    [2100, 'ოცდაერთი ლარი და 00 თეთრი'],
    [9900, 'ოთხმოცდაცხრამეტი ლარი და 00 თეთრი'],
    [10000, 'ასი ლარი და 00 თეთრი'],
    [10100, 'ას ერთი ლარი და 00 თეთრი'],
    [99900, 'ცხრაას ოთხმოცდაცხრამეტი ლარი და 00 თეთრი'],
    [100000, 'ათასი ლარი და 00 თეთრი'],
    [720000, 'შვიდი ათას ორასი ლარი და 00 თეთრი'],
    [100000000, 'ერთი მილიონი ლარი და 00 თეთრი'],
    [5, 'ნული ლარი და 05 თეთრი'],
    [150, 'ერთი ლარი და 50 თეთრი'],
    [610169, 'ექვსი ათას ას ერთი ლარი და 69 თეთრი'],
    [109831, 'ათას ოთხმოცდათვრამეტი ლარი და 31 თეთრი'],
    [99999, 'ცხრაას ოთხმოცდაცხრამეტი ლარი და 99 თეთრი'],
  ])('%i tetri -> %s', (minor, words) => {
    expect(amountInWordsKa(minor, 'GEL')).toBe(words);
  });

  it('uses the currency names', () => {
    expect(amountInWordsKa(125050, 'USD')).toBe('ათას ორას ორმოცდაათი აშშ დოლარი და 50 ცენტი');
    expect(amountInWordsKa(10001, 'EUR')).toBe('ასი ევრო და 01 ცენტი');
  });
});

describe('numberToWordsEn', () => {
  it.each([
    [0, 'zero'],
    [1, 'one'],
    [19, 'nineteen'],
    [20, 'twenty'],
    [21, 'twenty-one'],
    [99, 'ninety-nine'],
    [100, 'one hundred'],
    [101, 'one hundred one'],
    [999, 'nine hundred ninety-nine'],
    [1000, 'one thousand'],
    [7200, 'seven thousand two hundred'],
    [1000000, 'one million'],
    [1234567, 'one million two hundred thirty-four thousand five hundred sixty-seven'],
  ])('%i -> %s', (n, words) => {
    expect(numberToWordsEn(n)).toBe(words);
  });
});

describe('amountInWordsEn', () => {
  it.each([
    [0, 'GEL', 'Zero lari and 00 tetri'],
    [100, 'GEL', 'One lari and 00 tetri'],
    [720000, 'GEL', 'Seven thousand two hundred lari and 00 tetri'],
    [100000000, 'GEL', 'One million lari and 00 tetri'],
    [150, 'GEL', 'One lari and 50 tetri'],
    [100, 'USD', 'One US dollar and 00 cents'],
    [125050, 'USD', 'One thousand two hundred fifty US dollars and 50 cents'],
    [100, 'EUR', 'One euro and 00 cents'],
    [10001, 'EUR', 'One hundred euros and 01 cents'],
  ] as const)('%i %s -> %s', (minor, currency, words) => {
    expect(amountInWordsEn(minor, currency)).toBe(words);
  });
});
