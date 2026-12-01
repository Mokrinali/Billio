import { describe, expect, it } from 'vitest';
import { displayStatus, remainingAmount, type StatusInput } from './invoiceStatus.ts';

const today = '2026-12-01';
const base: StatusInput = { status: 'SENT', dueDate: '2026-12-10', total: 10000, paid: 0 };

describe('displayStatus', () => {
  it.each([
    [{ status: 'DRAFT' as const, dueDate: '2026-11-01' }, 'DRAFT'],
    [{}, 'SENT'],
    [{ dueDate: null }, 'SENT'],
    [{ dueDate: '2026-12-01' }, 'SENT'], // due today is still on time
    [{ dueDate: '2026-11-30' }, 'OVERDUE'], // due yesterday
    [{ dueDate: '2026-11-30', paid: 4000 }, 'OVERDUE'], // partly paid and late
    [{ dueDate: '2026-11-30', paid: 10000 }, 'PAID'], // fully paid
    [{ paid: 12000 }, 'PAID'],
    [{ status: 'PAID' as const, dueDate: '2026-11-01' }, 'PAID'], // marked paid by hand
    [{ total: 0 }, 'SENT'], // nothing to pay is not "paid" by payments
  ])('%j -> %s', (overrides, expected) => {
    expect(displayStatus({ ...base, ...overrides }, today)).toBe(expected);
  });
});

describe('remainingAmount', () => {
  it('is what is left to pay', () => {
    expect(remainingAmount({ ...base, paid: 2500 }, today)).toBe(7500);
    expect(remainingAmount({ ...base, dueDate: '2026-11-01', paid: 2500 }, today)).toBe(7500);
  });

  it('is zero for drafts and paid invoices', () => {
    expect(remainingAmount({ ...base, status: 'DRAFT' }, today)).toBe(0);
    expect(remainingAmount({ ...base, status: 'PAID' }, today)).toBe(0);
    expect(remainingAmount({ ...base, paid: 10000 }, today)).toBe(0);
  });
});
