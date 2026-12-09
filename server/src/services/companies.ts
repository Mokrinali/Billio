import {
  DEFAULT_PAYMENT_TERMS,
  effectiveNextNumber,
  previewNextNumber,
  type CompanyDto,
  type CompanyListItem,
  type Currency,
  type InvoiceTemplate,
  type Language,
  type NumberingDto,
  type VatMode,
} from '@billio/shared';
import type { Company, NumberSequence, Prisma } from '@prisma/client';
import { prisma } from '../db.ts';
import { notFound } from '../http.ts';
import { imageUrl } from '../images.ts';

export function toCompanyDto(company: Company): CompanyDto {
  return {
    id: company.id,
    name: company.name,
    taxId: company.taxId,
    address: company.address,
    phone: company.phone,
    website: company.website,
    email: company.email,
    logoUrl: imageUrl(company.logoPath),
    signatureUrl: imageUrl(company.signaturePath),
    stampUrl: imageUrl(company.stampPath),
    autoInsertSignature: company.autoInsertSignature,
    invoiceTemplate: company.invoiceTemplate as InvoiceTemplate,
    accentColor: company.accentColor,
    qrEnabled: company.qrEnabled,
    actTextTemplate: company.actTextTemplate,
    defaultCurrency: company.defaultCurrency as Currency,
    defaultVatMode: company.defaultVatMode as VatMode,
    defaultLanguage: company.defaultLanguage as Language,
    defaultPaymentTermId: company.defaultPaymentTermId,
    smtpHost: company.smtpHost,
    smtpPort: company.smtpPort,
    smtpUser: company.smtpUser,
    smtpFromName: company.smtpFromName,
    smtpPasswordSet: company.smtpPasswordEnc !== '',
    rsUser: company.rsUser,
    rsPasswordSet: company.rsPasswordEnc !== '',
    rsServiceUser: company.rsServiceUser,
    rsServicePasswordSet: company.rsServicePasswordEnc !== '',
    rsStartAddress: company.rsStartAddress,
    rsWaybillEnabled: rsWaybillEnabled(company),
    rsTaxDocumentEnabled: rsTaxDocumentEnabled(company),
  };
}

type RsFields = Pick<Company, 'rsUser' | 'rsPasswordEnc' | 'rsServiceUser' | 'rsServicePasswordEnc'>;

export const rsWaybillEnabled = (company: RsFields) => company.rsServiceUser !== '' && company.rsServicePasswordEnc !== '';
export const rsTaxDocumentEnabled = (company: RsFields) => company.rsUser !== '' && company.rsPasswordEnc !== '';

/** The fields a company list item needs. */
export const companyListSelect = {
  id: true,
  name: true,
  rsUser: true,
  rsPasswordEnc: true,
  rsServiceUser: true,
  rsServicePasswordEnc: true,
} as const;

export function toCompanyListItem(company: Pick<Company, 'id' | 'name'> & RsFields): CompanyListItem {
  return { id: company.id, name: company.name, rsEnabled: rsWaybillEnabled(company) || rsTaxDocumentEnabled(company) };
}

/**
 * `preview` is the number the next document will get; pass the real one (peekNumber) when known,
 * since numbers typed by hand are skipped. `nextNumber` already reflects a due yearly reset.
 */
export function toNumberingDto(sequence: NumberSequence, preview?: string, today = new Date()): NumberingDto {
  return {
    prefix: sequence.prefix,
    nextNumber: effectiveNextNumber(sequence, today.getFullYear()),
    digits: sequence.digits,
    yearlyReset: sequence.yearlyReset,
    preview: preview ?? previewNextNumber(sequence, today),
  };
}

export async function getCompanyOr404(id: number): Promise<Company> {
  const company = await prisma.company.findUnique({ where: { id } });
  if (!company) throw notFound('კომპანია');
  return company;
}

/** Creates a company with its invoice numbering and the standard payment term templates. */
export async function createCompany(name: string): Promise<Company> {
  return prisma.$transaction(async (tx) => {
    const company = await tx.company.create({ data: { name } });
    await tx.numberSequence.create({
      data: {
        companyId: company.id,
        docType: 'INVOICE',
        prefix: 'INV-',
        nextNumber: 1,
        digits: 4,
        lastResetYear: new Date().getFullYear(),
      },
    });
    const firstTerm = await createDefaultTerms(tx, company.id);
    const updated = await tx.company.update({
      where: { id: company.id },
      data: { defaultPaymentTermId: firstTerm },
    });

    const settings = await tx.appSettings.findUnique({ where: { id: 1 } });
    if (!settings?.activeCompanyId) {
      await tx.appSettings.upsert({
        where: { id: 1 },
        create: { id: 1, activeCompanyId: company.id },
        update: { activeCompanyId: company.id },
      });
    }
    return updated;
  });
}

async function createDefaultTerms(tx: Prisma.TransactionClient, companyId: number): Promise<number> {
  let firstId = 0;
  for (const term of DEFAULT_PAYMENT_TERMS) {
    const created = await tx.termTemplate.create({
      data: { companyId, kind: 'PAYMENT', title: term.title, text: term.text },
    });
    firstId ||= created.id;
  }
  return firstId;
}

/** The active company id, falling back to the first company when the stored one is gone. */
export async function getActiveCompanyId(): Promise<number | null> {
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 } });
  if (settings?.activeCompanyId) {
    const exists = await prisma.company.findUnique({ where: { id: settings.activeCompanyId }, select: { id: true } });
    if (exists) return exists.id;
  }
  const first = await prisma.company.findFirst({ orderBy: { id: 'asc' }, select: { id: true } });
  return first?.id ?? null;
}

export async function setActiveCompanyId(companyId: number | null): Promise<void> {
  await prisma.appSettings.upsert({
    where: { id: 1 },
    create: { id: 1, activeCompanyId: companyId },
    update: { activeCompanyId: companyId },
  });
}
