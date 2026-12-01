import { Router, type Response } from 'express';
import { idParam } from '../http.ts';
import {
  contentDisposition,
  loadActDocument,
  loadInvoiceDocument,
  loadQuoteDocument,
  pdfFileName,
} from '../document/invoiceDocument.ts';
import { renderPdf } from '../document/pdf.ts';

export const documentsRouter = Router();

/** An A4 page for the browser (also used for printing). The page needs no scripts. */
function sendHtml(res: Response, html: string) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Keeps anything typed into a document from running as code.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:");
  res.send(html);
}

async function sendPdf(res: Response, html: string, number: string, fileName: string, inline: boolean) {
  const pdf = await renderPdf(html, number);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', contentDisposition(fileName, inline ? 'inline' : 'attachment'));
  res.send(pdf);
}

documentsRouter.get('/invoices/:id/document', async (req, res) => {
  sendHtml(res, (await loadInvoiceDocument(idParam(req.params.id), 'screen')).html);
});

documentsRouter.get('/invoices/:id/pdf', async (req, res) => {
  const { html, invoice } = await loadInvoiceDocument(idParam(req.params.id), 'pdf');
  await sendPdf(res, html, invoice.number, pdfFileName(invoice), req.query.inline === '1');
});

documentsRouter.get('/quotes/:id/document', async (req, res) => {
  sendHtml(res, (await loadQuoteDocument(idParam(req.params.id), 'screen')).html);
});

documentsRouter.get('/quotes/:id/pdf', async (req, res) => {
  const doc = await loadQuoteDocument(idParam(req.params.id), 'pdf');
  await sendPdf(res, doc.html, doc.number, pdfFileName(doc, 'Quote'), req.query.inline === '1');
});

documentsRouter.get('/acts/:id/document', async (req, res) => {
  sendHtml(res, (await loadActDocument(idParam(req.params.id), 'screen')).html);
});

documentsRouter.get('/acts/:id/pdf', async (req, res) => {
  const doc = await loadActDocument(idParam(req.params.id), 'pdf');
  await sendPdf(res, doc.html, doc.number, pdfFileName(doc, 'Act'), req.query.inline === '1');
});
