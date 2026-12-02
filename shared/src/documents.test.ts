import { describe, expect, it } from 'vitest';
import { DEFAULT_ACT_TEMPLATE, fillActTemplate } from './documents.ts';

const values = {
  seller: 'შპს გრავიტა',
  buyer: 'შპს ტოიოტა ცენტრი თეგეტა',
  invoiceNumber: 'INV-0001',
  invoiceDate: '01.12.2026',
  total: '7,200.00 ₾',
};

describe('fillActTemplate', () => {
  it('fills every word in braces', () => {
    const text = fillActTemplate(DEFAULT_ACT_TEMPLATE, values);
    for (const value of Object.values(values)) expect(text).toContain(value);
    expect(text).not.toMatch(/\{[^}]+\}/);
  });

  it('uses the default text when the template is empty', () => {
    expect(fillActTemplate('  ', values)).toBe(fillActTemplate(DEFAULT_ACT_TEMPLATE, values));
  });

  it('keeps a custom text and repeats tokens', () => {
    expect(fillActTemplate('{მყიდველი} მიიღო. {მყიდველი} ადასტურებს. {უცნობი}', values)).toBe(
      'შპს ტოიოტა ცენტრი თეგეტა მიიღო. შპს ტოიოტა ცენტრი თეგეტა ადასტურებს. {უცნობი}',
    );
  });
});

describe('placeholders are filled literally, in one pass', () => {
  it('keeps "$" in names and does not replace a placeholder that came from a value', () => {
    const text = fillActTemplate('{გამყიდველი} / {მყიდველი} / {ინვოისი}', {
      ...values,
      seller: 'A $& B $$ C',
      buyer: 'შპს {ინვოისი}',
    });
    expect(text).toBe(`A $& B $$ C / შპს {ინვოისი} / ${values.invoiceNumber}`);
  });
});
