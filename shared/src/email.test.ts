import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EMAIL_TEMPLATES,
  EMAIL_TEMPLATE_TOKENS,
  emailLanguageFor,
  fillEmailTemplate,
  isEmail,
  parseRecipients,
  reminderGroup,
} from './email.ts';

const values = {
  customer: 'შპს მაგალითი',
  invoiceNumber: 'INV-0007',
  amount: '7,200.00 ₾',
  dueDate: '15.12.2026',
  company: 'Billio LLC',
};

describe('fillEmailTemplate', () => {
  it('replaces every token, also repeated ones', () => {
    expect(fillEmailTemplate('{მყიდველი}: № {ინვოისი}, {თანხა}, {ვადა}. {გამყიდველი} / {ინვოისი}', values)).toBe(
      'შპს მაგალითი: № INV-0007, 7,200.00 ₾, 15.12.2026. Billio LLC / INV-0007',
    );
  });

  it('shows a dash when there is no due date', () => {
    expect(fillEmailTemplate('ვადა: {ვადა}', { ...values, dueDate: '' })).toBe('ვადა: —');
  });

  it('leaves unknown braces alone', () => {
    expect(fillEmailTemplate('{სხვა} {ინვოისი}', values)).toBe('{სხვა} INV-0007');
  });

  it('default templates use only known tokens and leave none unfilled', () => {
    for (const kind of Object.values(DEFAULT_EMAIL_TEMPLATES)) {
      for (const template of Object.values(kind)) {
        for (const text of [template.subject, template.body]) {
          const tokens = text.match(/\{[^}]+\}/g) ?? [];
          for (const token of tokens) expect(Object.keys(EMAIL_TEMPLATE_TOKENS)).toContain(token);
          expect(fillEmailTemplate(text, values)).not.toMatch(/\{[^}]+\}/);
        }
      }
    }
  });
});

describe('emailLanguageFor', () => {
  it('writes in English only to English invoices', () => {
    expect(emailLanguageFor('EN')).toBe('EN');
    expect(emailLanguageFor('KA')).toBe('KA');
    expect(emailLanguageFor('BILINGUAL')).toBe('KA');
  });
});

describe('recipients', () => {
  it('accepts normal addresses and rejects broken ones', () => {
    expect(isEmail('info@billio.ge')).toBe(true);
    expect(isEmail('n.kikiani+test@mail.co.uk')).toBe(true);
    expect(isEmail('info@billio')).toBe(false);
    expect(isEmail('info billio.ge')).toBe(false);
    expect(isEmail('@billio.ge')).toBe(false);
  });

  it('splits by comma, semicolon and spaces, drops duplicates', () => {
    expect(parseRecipients(' a@x.ge, b@y.com;  A@x.ge c@z.org ')).toEqual({
      emails: ['a@x.ge', 'b@y.com', 'c@z.org'],
      invalid: [],
    });
  });

  it('reports what is not an address', () => {
    expect(parseRecipients('a@x.ge, wrong')).toEqual({ emails: ['a@x.ge'], invalid: ['wrong'] });
    expect(parseRecipients('   ')).toEqual({ emails: [], invalid: [] });
  });
});

describe('reminderGroup', () => {
  const today = '2026-12-01';
  const sent = { status: 'SENT' as const, total: 10000, paid: 0 };

  it('due today or within three days is "due soon"', () => {
    expect(reminderGroup({ ...sent, dueDate: '2026-12-01' }, today)).toBe('DUE_SOON');
    expect(reminderGroup({ ...sent, dueDate: '2026-12-04' }, today)).toBe('DUE_SOON');
    expect(reminderGroup({ ...sent, dueDate: '2026-12-05' }, today)).toBeNull();
  });

  it('crosses month and year ends', () => {
    expect(reminderGroup({ ...sent, dueDate: '2027-01-02' }, '2026-12-30')).toBe('DUE_SOON');
    expect(reminderGroup({ ...sent, dueDate: '2027-01-03' }, '2026-12-30')).toBeNull();
  });

  it('a passed due date is overdue', () => {
    expect(reminderGroup({ ...sent, dueDate: '2026-11-30' }, today)).toBe('OVERDUE');
    expect(reminderGroup({ ...sent, paid: 4000, dueDate: '2026-11-30' }, today)).toBe('OVERDUE');
  });

  it('drafts, paid invoices and invoices without a due date need no reminder', () => {
    expect(reminderGroup({ ...sent, status: 'DRAFT', dueDate: '2026-11-30' }, today)).toBeNull();
    expect(reminderGroup({ ...sent, status: 'PAID', dueDate: '2026-11-30' }, today)).toBeNull();
    expect(reminderGroup({ ...sent, paid: 10000, dueDate: '2026-12-02' }, today)).toBeNull();
    expect(reminderGroup({ ...sent, dueDate: null }, today)).toBeNull();
  });
});
