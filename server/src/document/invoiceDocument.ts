import fs from 'node:fs/promises';
import path from 'node:path';
import { formatMinor, type InvoiceDto, type InvoiceTemplate } from '@billio/shared';
import QRCode from 'qrcode';
import { prisma } from '../db.ts';
import { notFound } from '../http.ts';
import { isStoredImagePath } from '../images.ts';
import { uploadsDir } from '../paths.ts';
import { invoiceInclude, toInvoiceDto } from '../routes/invoices.ts';
import { quoteInclude, toQuoteDto } from '../routes/quotes.ts';
import { embeddedFontCss } from './fonts.ts';
import { renderActHtml, renderInvoiceHtml, type DocumentCompany, type DocumentData } from './invoiceHtml.ts';

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml' };

/** An uploaded image as a data URL, so the document carries everything it needs. */
async function imageDataUrl(relative: string | null): Promise<string | null> {
  if (!relative || !isStoredImagePath(relative)) return null;
  try {
    const data = await fs.readFile(path.join(uploadsDir(), relative));
    return `data:${MIME[path.extname(relative).slice(1)]};base64,${data.toString('base64')}`;
  } catch {
    return null; // A missing file leaves an empty space rather than failing the whole invoice.
  }
}

/** The text inside the QR code: recipient, IBAN, amount, currency and invoice number. */
export function qrText(invoice: InvoiceDto, recipient: string): string {
  const english = invoice.language === 'EN';
  const rows = english
    ? [`Recipient: ${recipient}`, `IBAN: ${invoice.iban}`, `Amount: ${formatMinor(invoice.total).replace(/,/g, '')} ${invoice.currency}`, `Invoice: ${invoice.number}`]
    : [`მიმღები: ${recipient}`, `IBAN: ${invoice.iban}`, `თანხა: ${formatMinor(invoice.total).replace(/,/g, '')} ${invoice.currency}`, `ინვოისი: ${invoice.number}`];
  return rows.join('\n');
}

/**
 * The bank's payment link of the invoice's account. Only while that account still has the IBAN the
 * invoice shows: a link for a different account must never sit next to these bank details.
 */
async function paymentLinkFor(bankAccountId: number | null, iban: string): Promise<string> {
  if (bankAccountId === null) return '';
  const account = await prisma.bankAccount.findUnique({ where: { id: bankAccountId }, select: { iban: true, paymentLink: true } });
  return account && account.iban === iban ? account.paymentLink : '';
}

export async function loadInvoiceDocument(invoiceId: number, mode: 'pdf' | 'screen') {
  const invoice = await prisma.invoice.findFirst({ where: { id: invoiceId, deletedAt: null }, include: invoiceInclude });
  if (!invoice) throw notFound('ინვოისი');
  const { company, documentCompany, images } = await companyForDocument(invoice.companyId);
  const dto = toInvoiceDto(invoice);
  const link = company.qrEnabled && dto.iban ? await paymentLinkFor(invoice.bankAccountId, dto.iban) : '';
  const qrSvg =
    company.qrEnabled && dto.iban
      ? await QRCode.toString(link || qrText(dto, company.name), { type: 'svg', errorCorrectionLevel: 'M', margin: 0 })
      : null;

  const html = renderInvoiceHtml({
    invoice: dto,
    company: documentCompany,
    images,
    qrSvg,
    qrIsPaymentLink: Boolean(link),
    fontCss: embeddedFontCss(),
    mode,
  });
  return { html, invoice: dto };
}

/** Company details and images (as data URLs) that every document shows. */
async function companyForDocument(companyId: number) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  const [logo, signature, stamp] = await Promise.all([
    imageDataUrl(company.logoPath),
    imageDataUrl(company.signaturePath),
    imageDataUrl(company.stampPath),
  ]);
  const documentCompany: DocumentCompany = {
    name: company.name,
    taxId: company.taxId,
    address: company.address,
    phone: company.phone,
    email: company.email,
    website: company.website,
    invoiceTemplate: company.invoiceTemplate as InvoiceTemplate,
    accentColor: company.accentColor,
    autoInsertSignature: company.autoInsertSignature,
  };
  return { company, documentCompany, images: { logo, signature, stamp } };
}

/** A commercial offer: the invoice layout with its own title and "valid until"; no QR code. */
export async function loadQuoteDocument(quoteId: number, mode: 'pdf' | 'screen') {
  const quote = await prisma.quote.findFirst({ where: { id: quoteId, deletedAt: null }, include: quoteInclude });
  if (!quote) throw notFound('წინადადება');
  const { documentCompany, images } = await companyForDocument(quote.companyId);
  const dto = toQuoteDto(quote);
  const data: DocumentData = { ...dto, dueDate: null };
  const html = renderInvoiceHtml({
    invoice: data,
    kind: 'quote',
    validUntil: dto.validUntil,
    company: documentCompany,
    images,
    qrSvg: null,
    fontCss: embeddedFontCss(),
    mode,
  });
  return { html, number: quote.number, customerName: quote.customerName };
}

export async function loadActDocument(actId: number, mode: 'pdf' | 'screen') {
  const act = await prisma.act.findFirst({ where: { id: actId, deletedAt: null }, include: { invoice: { include: invoiceInclude } } });
  if (!act) throw notFound('აქტი');
  const { documentCompany, images } = await companyForDocument(act.companyId);
  const html = renderActHtml({
    act: { number: act.number, date: act.date.toISOString().slice(0, 10), text: act.text },
    invoice: toInvoiceDto(act.invoice),
    company: documentCompany,
    images,
    fontCss: embeddedFontCss(),
    mode,
  });
  return { html, number: act.number, customerName: act.invoice.customerName };
}

/** "Invoice_INV-2026-0001_შპს ალფა.pdf", with characters that are not allowed in file names removed. */
export function pdfFileName(invoice: Pick<InvoiceDto, 'number' | 'customerName'>, prefix = 'Invoice'): string {
  const clean = (value: string) =>
    value
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
  const parts = [prefix, clean(invoice.number), clean(invoice.customerName)].filter(Boolean);
  return `${parts.join('_')}.pdf`;
}

/** Content-Disposition that keeps Georgian letters (RFC 5987) with an ASCII fallback. */
export function contentDisposition(fileName: string, disposition: 'attachment' | 'inline'): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
