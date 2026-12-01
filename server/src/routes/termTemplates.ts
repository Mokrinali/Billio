import { TERM_KINDS, type TermKind, type TermTemplateDto } from '@billio/shared';
import type { TermTemplate } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { idParam, notFound, parse } from '../http.ts';
import { getCompanyOr404 } from '../services/companies.ts';

export const termTemplatesRouter = Router();

export function toTermDto(term: TermTemplate): TermTemplateDto {
  return { id: term.id, kind: term.kind as TermKind, title: term.title, text: term.text };
}

const fields = {
  kind: z.enum(TERM_KINDS),
  title: z.string().trim().min(1, 'სათაური სავალდებულოა').max(100, 'მაქსიმუმ 100 სიმბოლო'),
  text: z.string().trim().min(1, 'ტექსტი სავალდებულოა').max(2000, 'მაქსიმუმ 2000 სიმბოლო'),
};

termTemplatesRouter.get('/companies/:id/term-templates', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const kind = parse(z.enum(TERM_KINDS).optional(), req.query.kind);
  const terms = await prisma.termTemplate.findMany({
    where: { companyId, ...(kind ? { kind } : {}) },
    orderBy: { id: 'asc' },
  });
  res.json(terms.map(toTermDto));
});

termTemplatesRouter.post('/companies/:id/term-templates', async (req, res) => {
  const companyId = idParam(req.params.id);
  await getCompanyOr404(companyId);
  const data = parse(z.object(fields).strict(), req.body);
  res.status(201).json(toTermDto(await prisma.termTemplate.create({ data: { ...data, companyId } })));
});

termTemplatesRouter.patch('/term-templates/:id', async (req, res) => {
  const id = idParam(req.params.id);
  if (!(await prisma.termTemplate.findUnique({ where: { id } }))) throw notFound('შაბლონი');
  const data = parse(z.object({ title: fields.title, text: fields.text }).partial().strict(), req.body);
  res.json(toTermDto(await prisma.termTemplate.update({ where: { id }, data })));
});

termTemplatesRouter.delete('/term-templates/:id', async (req, res) => {
  const id = idParam(req.params.id);
  const term = await prisma.termTemplate.findUnique({ where: { id } });
  if (!term) throw notFound('შაბლონი');
  await prisma.$transaction([
    // A deleted template can no longer be the company's default.
    prisma.company.updateMany({ where: { id: term.companyId, defaultPaymentTermId: id }, data: { defaultPaymentTermId: null } }),
    prisma.termTemplate.delete({ where: { id } }),
  ]);
  res.status(204).end();
});
