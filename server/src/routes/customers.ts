import { normalizeTaxId, taxIdError, type CustomerDto } from '@billio/shared';
import type { Customer } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { HttpError, idParam, notFound, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';

export const customersRouter = Router();

type CustomerWithCount = Customer & { _count: { invoices: number } };

function toDto(customer: CustomerWithCount): CustomerDto {
  return {
    id: customer.id,
    companyId: customer.companyId,
    name: customer.name,
    taxId: customer.taxId,
    address: customer.address,
    phone: customer.phone,
    email: customer.email,
    contactPerson: customer.contactPerson,
    note: customer.note,
    archived: customer.archivedAt !== null,
    invoiceCount: customer._count.invoices,
  };
}

const withCount = { _count: { select: { invoices: true } } } as const;

const text = (max: number) => z.string().trim().max(max, `მაქსიმუმ ${max} სიმბოლო`);

const fields = {
  name: z.string().trim().min(1, 'სახელი სავალდებულოა').max(200, 'მაქსიმუმ 200 სიმბოლო'),
  taxId: z
    .string('საიდენტიფიკაციო კოდი სავალდებულოა')
    .transform(normalizeTaxId)
    .superRefine((value, ctx) => {
      const message = taxIdError(value);
      if (message) ctx.addIssue({ code: 'custom', message });
    }),
  address: text(300),
  phone: text(50),
  email: z.union([z.literal(''), z.string().trim().max(200).pipe(z.email('არასწორი ელფოსტა'))]),
  contactPerson: text(200),
  note: text(2000),
};

const createSchema = z
  .object({
    ...fields,
    address: fields.address.default(''),
    phone: fields.phone.default(''),
    email: fields.email.default(''),
    contactPerson: fields.contactPerson.default(''),
    note: fields.note.default(''),
    /** Set after the user has seen the duplicate tax ID warning and chose to save anyway. */
    confirmDuplicate: z.boolean().default(false),
  })
  .strict();

const patchSchema = z
  .object({ ...fields, archived: z.boolean(), confirmDuplicate: z.boolean() })
  .partial()
  .strict();

async function customerOr404(id: number): Promise<CustomerWithCount> {
  const customer = await prisma.customer.findUnique({ where: { id }, include: withCount });
  if (!customer) throw notFound('მყიდველი');
  return customer;
}

/** Throws a 409 warning when another customer of the company already uses this tax ID. */
async function checkDuplicate(companyId: number, taxId: string, exceptId?: number): Promise<void> {
  const other = await prisma.customer.findFirst({
    where: { companyId, taxId, ...(exceptId ? { id: { not: exceptId } } : {}) },
    orderBy: { id: 'asc' },
  });
  if (other) {
    throw new HttpError(409, `ამ კოდით უკვე არის მყიდველი: ${other.name}`, 'taxId', {
      duplicate: { id: other.id, name: other.name, archived: other.archivedAt !== null },
    });
  }
}

customersRouter.get('/companies/:id/customers', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const { q, archived } = parse(
    z.object({ q: z.string().optional(), archived: z.enum(['0', '1']).optional() }),
    req.query,
  );

  const customers = await prisma.customer.findMany({
    where: { companyId, archivedAt: archived === '1' ? { not: null } : null },
    include: withCount,
    orderBy: { name: 'asc' },
  });

  // Partial match on name or tax ID. Filtering here keeps it exact for Georgian and Latin text
  // and lets "404 988" find "404988554".
  const needle = (q ?? '').trim().toLocaleLowerCase('ka');
  const needleDigits = normalizeTaxId(needle);
  const found = needle
    ? customers.filter(
        (customer) =>
          customer.name.toLocaleLowerCase('ka').includes(needle) ||
          (needleDigits !== '' && customer.taxId.includes(needleDigits)),
      )
    : customers;

  res.json(found.map(toDto));
});

customersRouter.post('/companies/:id/customers', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const { confirmDuplicate, ...data } = parse(createSchema, req.body);
  if (!confirmDuplicate) await checkDuplicate(companyId, data.taxId);
  const customer = await prisma.customer.create({ data: { ...data, companyId }, include: withCount });
  res.status(201).json(toDto(customer));
});

customersRouter.get('/customers/:id', async (req, res) => {
  res.json(toDto(await customerOr404(idParam(req.params.id))));
});

customersRouter.patch('/customers/:id', async (req, res) => {
  const customer = await customerOr404(idParam(req.params.id));
  const { confirmDuplicate, archived, ...data } = parse(patchSchema, req.body);
  if (data.taxId !== undefined && data.taxId !== customer.taxId && !confirmDuplicate) {
    await checkDuplicate(customer.companyId, data.taxId, customer.id);
  }
  const updated = await prisma.customer.update({
    where: { id: customer.id },
    data: {
      ...data,
      ...(archived === undefined ? {} : { archivedAt: archived ? (customer.archivedAt ?? new Date()) : null }),
    },
    include: withCount,
  });
  res.json(toDto(updated));
});

customersRouter.delete('/customers/:id', async (req, res) => {
  const customer = await customerOr404(idParam(req.params.id));
  const quotes = await prisma.quote.count({ where: { customerId: customer.id } });
  if (customer._count.invoices + quotes > 0) {
    throw new HttpError(409, 'ამ მყიდველს აქვს ინვოისები, ამიტომ ვერ წაიშლება. შეგიძლია დააარქივო.');
  }
  await prisma.customer.delete({ where: { id: customer.id } });
  res.status(204).end();
});
