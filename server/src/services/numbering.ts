// Document numbering for invoices, quotes and acts: each type has its own counter per company.
import { DEFAULT_PREFIX, effectiveNextNumber, formatDocNumber, type DocType } from '@billio/shared';
import type { NumberSequence, Prisma } from '@prisma/client';
import { HttpError } from '../http.ts';

type Tx = Prisma.TransactionClient;

export async function sequenceFor(tx: Tx, companyId: number, docType: DocType): Promise<NumberSequence> {
  return tx.numberSequence.upsert({
    where: { companyId_docType: { companyId, docType } },
    create: { companyId, docType, prefix: DEFAULT_PREFIX[docType], digits: 4, lastResetYear: new Date().getFullYear() },
    update: {},
  });
}

/** Is this number already used by a document of this type (deleted ones included)? */
async function taken(tx: Tx, companyId: number, docType: DocType, number: string): Promise<boolean> {
  const where = { companyId_number: { companyId, number } };
  const select = { id: true } as const;
  if (docType === 'INVOICE') return Boolean(await tx.invoice.findUnique({ where, select }));
  if (docType === 'QUOTE') return Boolean(await tx.quote.findUnique({ where, select }));
  return Boolean(await tx.act.findUnique({ where, select }));
}

/** The first free number from the counter on, skipping numbers already taken (e.g. typed by hand). */
async function firstFree(tx: Tx, companyId: number, docType: DocType, sequence: NumberSequence, year: number) {
  let counter = effectiveNextNumber(sequence, year);
  for (let attempt = 0; attempt < 10_000; attempt++, counter++) {
    const number = formatDocNumber(sequence.prefix, counter, sequence.digits, year);
    // Deleted documents still hold their number, so it is never given out again.
    if (!(await taken(tx, companyId, docType, number))) return { number, counter };
  }
  // Only if the counter was set back below a very long run of numbers already in use.
  throw new HttpError(409, 'თავისუფალი ნომერი ვერ მოიძებნა. პარამეტრებში ნუმერაციის „შემდეგი ნომერი“ გაზარდე.');
}

/** The number the next document will get, without reserving it. */
export async function peekNumber(tx: Tx, companyId: number, docType: DocType, today = new Date()): Promise<string> {
  const sequence = await sequenceFor(tx, companyId, docType);
  return (await firstFree(tx, companyId, docType, sequence, today.getFullYear())).number;
}

/** Takes the next number and moves the counter on. Must run inside the transaction that saves the document. */
export async function reserveNumber(tx: Tx, companyId: number, docType: DocType, today = new Date()): Promise<string> {
  const year = today.getFullYear();
  const sequence = await sequenceFor(tx, companyId, docType);
  const { number, counter } = await firstFree(tx, companyId, docType, sequence, year);
  await tx.numberSequence.update({ where: { id: sequence.id }, data: { nextNumber: counter + 1, lastResetYear: year } });
  return number;
}

/** Number to use when saving: the next automatic one, or the one typed by hand if it is free. */
export async function numberForNew(
  tx: Tx,
  companyId: number,
  docType: DocType,
  typed: string | null,
  onTaken: () => Error,
): Promise<string> {
  if (typed === null || typed === (await peekNumber(tx, companyId, docType))) return reserveNumber(tx, companyId, docType);
  if (await taken(tx, companyId, docType, typed)) throw onTaken();
  return typed;
}

export const peekInvoiceNumber = (tx: Tx, companyId: number) => peekNumber(tx, companyId, 'INVOICE');
export const reserveInvoiceNumber = (tx: Tx, companyId: number) => reserveNumber(tx, companyId, 'INVOICE');
