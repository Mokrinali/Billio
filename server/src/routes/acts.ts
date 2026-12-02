// Acceptance acts (მიღება-ჩაბარების აქტი): made from an invoice with one click.
import { fillActTemplate, formatMoney, isoToDisplay, type ActDto, type Currency } from '@billio/shared';
import type { Act, Invoice } from '@prisma/client';
import { Router } from 'express';
import { prisma } from '../db.ts';
import { HttpError, idParam, notFound } from '../http.ts';
import { reserveNumber } from '../services/numbering.ts';
import { dayToDate, isoDay, todayIso } from './invoices.ts';

export const actsRouter = Router();

export function toActDto(act: Act & { invoice: Invoice }): ActDto {
  return {
    id: act.id,
    companyId: act.companyId,
    number: act.number,
    date: isoDay(act.date),
    text: act.text,
    invoice: {
      id: act.invoice.id,
      number: act.invoice.number,
      date: isoDay(act.invoice.date),
      customerName: act.invoice.customerName,
      currency: act.invoice.currency as Currency,
      total: act.invoice.total,
    },
  };
}

export async function liveAct(id: number) {
  const act = await prisma.act.findFirst({ where: { id, deletedAt: null }, include: { invoice: true } });
  if (!act) throw notFound('აქტი');
  return act;
}

actsRouter.post('/invoices/:id/act', async (req, res) => {
  const invoice = await prisma.invoice.findFirst({
    where: { id: idParam(req.params.id), deletedAt: null },
    include: { company: true, acts: { where: { deletedAt: null }, select: { id: true, number: true } } },
  });
  if (!invoice) throw notFound('ინვოისი');
  if (invoice.status === 'DRAFT') throw new HttpError(409, 'მონახაზიდან აქტი ვერ შეიქმნება. ჯერ შეინახე ინვოისი.');
  if (invoice.acts[0]) {
    throw new HttpError(409, `ამ ინვოისზე უკვე არის აქტი № ${invoice.acts[0].number}`, undefined, { act: invoice.acts[0] });
  }

  // The text is filled in now and stored, so later template changes never alter an existing act.
  const text = fillActTemplate(invoice.company.actTextTemplate, {
    seller: invoice.company.name,
    buyer: invoice.customerName,
    invoiceNumber: invoice.number,
    invoiceDate: isoToDisplay(isoDay(invoice.date)),
    total: formatMoney(invoice.total, invoice.currency as Currency),
  });

  const act = await prisma.$transaction(async (tx) => {
    const number = await reserveNumber(tx, invoice.companyId, 'ACT');
    // Checked again here, after the number reservation took the write lock: two requests at once
    // (two tabs, a retry) must not create two acts for one invoice.
    const existing = await tx.act.findFirst({ where: { invoiceId: invoice.id, deletedAt: null }, select: { id: true, number: true } });
    if (existing) throw new HttpError(409, `ამ ინვოისზე უკვე არის აქტი № ${existing.number}`, undefined, { act: existing });
    return tx.act.create({
      data: { companyId: invoice.companyId, invoiceId: invoice.id, number, date: dayToDate(todayIso()), text },
      include: { invoice: true },
    });
  });
  res.status(201).json(toActDto(act));
});

actsRouter.get('/acts/:id', async (req, res) => {
  res.json(toActDto(await liveAct(idParam(req.params.id))));
});

/** Deleting keeps the record (hidden), so its number is never reused. A new act can then be made. */
actsRouter.delete('/acts/:id', async (req, res) => {
  const act = await liveAct(idParam(req.params.id));
  await prisma.act.update({ where: { id: act.id }, data: { deletedAt: new Date() } });
  res.status(204).end();
});
