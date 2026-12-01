import { effectiveNextNumber, formatDocNumber } from '@billio/shared';
import type { NumberSequence, Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

async function invoiceSequence(tx: Tx, companyId: number): Promise<NumberSequence> {
  return tx.numberSequence.upsert({
    where: { companyId_docType: { companyId, docType: 'INVOICE' } },
    create: { companyId, docType: 'INVOICE', prefix: 'INV-', digits: 4, lastResetYear: new Date().getFullYear() },
    update: {},
  });
}

/** The first free number from the counter on, skipping numbers already taken (e.g. typed by hand). */
async function firstFree(tx: Tx, companyId: number, sequence: NumberSequence, year: number) {
  let counter = effectiveNextNumber(sequence, year);
  for (let attempt = 0; attempt < 10_000; attempt++, counter++) {
    const number = formatDocNumber(sequence.prefix, counter, sequence.digits, year);
    // Deleted invoices still hold their number, so it is never given out again.
    const taken = await tx.invoice.findUnique({ where: { companyId_number: { companyId, number } }, select: { id: true } });
    if (!taken) return { number, counter };
  }
  throw new Error('No free invoice number found');
}

/** The number the next invoice will get, without reserving it. */
export async function peekInvoiceNumber(tx: Tx, companyId: number, today = new Date()): Promise<string> {
  const sequence = await invoiceSequence(tx, companyId);
  return (await firstFree(tx, companyId, sequence, today.getFullYear())).number;
}

/** Takes the next number and moves the counter on. Must run inside the transaction that saves the invoice. */
export async function reserveInvoiceNumber(tx: Tx, companyId: number, today = new Date()): Promise<string> {
  const year = today.getFullYear();
  const sequence = await invoiceSequence(tx, companyId);
  const { number, counter } = await firstFree(tx, companyId, sequence, year);
  await tx.numberSequence.update({ where: { id: sequence.id }, data: { nextNumber: counter + 1, lastResetYear: year } });
  return number;
}
