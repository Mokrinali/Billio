import { CURRENCIES, isValidIban, normalizeIban, type BankAccountDto, type Currency } from '@billio/shared';
import type { BankAccount } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { idParam, notFound, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';

export const bankAccountsRouter = Router();

function toDto(account: BankAccount): BankAccountDto {
  return {
    id: account.id,
    companyId: account.companyId,
    bankName: account.bankName,
    bankCode: account.bankCode,
    iban: account.iban,
    currency: account.currency as Currency,
    isDefault: account.isDefault,
    paymentLink: account.paymentLink,
  };
}

/** Empty, or a web address (https) from the bank: it ends up inside a QR code people scan. */
const paymentLink = z
  .string()
  .trim()
  .max(500, 'მაქსიმუმ 500 სიმბოლო')
  .refine((value) => {
    if (!value) return true;
    // URL() quietly drops tabs and line breaks, but the QR would carry the text as written.
    if (/\s/.test(value)) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'ჩასვი ბანკის აპიდან გაზიარებული ბმული, რომელიც https://-ით იწყება');

const fields = {
  bankName: z.string().trim().min(1, 'ბანკის სახელი სავალდებულოა').max(200, 'მაქსიმუმ 200 სიმბოლო'),
  bankCode: z.string().trim().max(20, 'მაქსიმუმ 20 სიმბოლო').transform((value) => value.toUpperCase()),
  iban: z
    .string()
    .transform(normalizeIban)
    .refine((value) => value.length > 0, 'IBAN სავალდებულოა')
    .refine(isValidIban, 'IBAN არასწორია. შეამოწმე ასოები და ციფრები.'),
  currency: z.enum(CURRENCIES, 'უცნობი ვალუტა'),
  paymentLink,
};

const createSchema = z
  .object({ ...fields, bankCode: fields.bankCode.default(''), currency: fields.currency.default('GEL'), paymentLink: paymentLink.default('') })
  .strict();

const patchSchema = z
  .object({
    ...fields,
    // An account can only be made the default; another account taking over clears it.
    isDefault: z.literal(true, 'ძირითადი ანგარიშის მოსახსნელად სხვა ანგარიში მონიშნე ძირითადად'),
  })
  .partial()
  .strict();

async function accountOr404(id: number): Promise<BankAccount> {
  const account = await prisma.bankAccount.findUnique({ where: { id } });
  if (!account) throw notFound('ანგარიში');
  return account;
}

async function listFor(companyId: number): Promise<BankAccountDto[]> {
  const accounts = await prisma.bankAccount.findMany({ where: { companyId }, orderBy: { id: 'asc' } });
  return accounts.map(toDto);
}

bankAccountsRouter.get('/companies/:id/bank-accounts', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  res.json(await listFor(companyId));
});

bankAccountsRouter.post('/companies/:id/bank-accounts', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const data = parse(createSchema, req.body);
  const hasDefault = await prisma.bankAccount.count({ where: { companyId, isDefault: true } });
  const account = await prisma.bankAccount.create({ data: { ...data, companyId, isDefault: hasDefault === 0 } });
  res.status(201).json(toDto(account));
});

bankAccountsRouter.patch('/bank-accounts/:id', async (req, res) => {
  const account = await accountOr404(idParam(req.params.id));
  const patch = parse(patchSchema, req.body);
  // The bank's link belongs to one account number: a new IBAN without a new link drops the old one,
  // so a QR never pays into the previous account.
  if (patch.iban !== undefined && patch.iban !== account.iban && patch.paymentLink === undefined) patch.paymentLink = '';
  const updated = await prisma.$transaction(async (tx) => {
    if (patch.isDefault) {
      await tx.bankAccount.updateMany({ where: { companyId: account.companyId }, data: { isDefault: false } });
    }
    return tx.bankAccount.update({ where: { id: account.id }, data: patch });
  });
  res.json(toDto(updated));
});

bankAccountsRouter.delete('/bank-accounts/:id', async (req, res) => {
  const account = await accountOr404(idParam(req.params.id));
  await prisma.$transaction(async (tx) => {
    await tx.bankAccount.delete({ where: { id: account.id } });
    if (account.isDefault) {
      const next = await tx.bankAccount.findFirst({ where: { companyId: account.companyId }, orderBy: { id: 'asc' } });
      if (next) await tx.bankAccount.update({ where: { id: next.id }, data: { isDefault: true } });
    }
  });
  res.status(204).end();
});
