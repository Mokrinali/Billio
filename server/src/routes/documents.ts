import { Router } from 'express';
import { idParam } from '../http.ts';
import { contentDisposition, loadInvoiceDocument, pdfFileName } from '../document/invoiceDocument.ts';
import { renderPdf } from '../document/pdf.ts';

export const documentsRouter = Router();

/** The invoice as an A4 page in the browser; also used for printing. */
documentsRouter.get('/invoices/:id/document', async (req, res) => {
  const { html } = await loadInvoiceDocument(idParam(req.params.id), 'screen');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // The page needs no scripts; this keeps anything typed into an invoice from running as code.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:");
  res.send(html);
});

documentsRouter.get('/invoices/:id/pdf', async (req, res) => {
  const { html, invoice } = await loadInvoiceDocument(idParam(req.params.id), 'pdf');
  const pdf = await renderPdf(html, invoice.number);
  const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', contentDisposition(pdfFileName(invoice), disposition));
  res.send(pdf);
});
