// Turns the invoice HTML into a PDF with Chromium. In the browser version that is Playwright's
// Chromium: one browser is started on first use and reused, each PDF gets its own short-lived page.
// The desktop version brings its own Chromium (Electron) and registers it with setPdfRenderer.
import type { Browser } from 'playwright';
import { HttpError } from '../http.ts';

/** Renders a self-contained HTML document to an A4 PDF, with the given footer on every page. */
export type PdfRenderer = (html: string, footerTemplate: string) => Promise<Buffer>;
let customRenderer: PdfRenderer | null = null;

/** Used by the desktop app: PDFs are then made by Electron instead of Playwright. */
export function setPdfRenderer(renderer: PdfRenderer): void {
  customRenderer = renderer;
}

let browser: Promise<Browser> | null = null;

async function getBrowser(): Promise<Browser> {
  if (!browser) {
    // Loaded only when needed: the desktop app never uses (or ships) Playwright.
    browser = import('playwright').then(({ chromium }) => chromium.launch()).catch((error: unknown) => {
      browser = null;
      throw error;
    });
  }
  const instance = await browser;
  if (!instance.isConnected()) {
    browser = null;
    return getBrowser();
  }
  return instance;
}

export async function closePdfBrowser(): Promise<void> {
  if (browser) {
    const instance = await browser.catch(() => null);
    browser = null;
    await instance?.close();
  }
}

/** Page numbers at the bottom of every page, e.g. "INV-2026-0001 · 1 / 2". */
function footer(documentNumber: string): string {
  const safe = documentNumber.replace(/[&<>"']/g, '');
  return `<div style="width:100%;font-size:7pt;color:#56635F;padding:0 14mm;display:flex;justify-content:flex-end;font-family:sans-serif">
    <span>${safe} · <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`;
}

/** PDFs rendered at once; more wait their turn, so a burst of requests cannot exhaust memory. */
const MAX_PARALLEL = 3;
let running = 0;
const queue: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => queue.push(resolve));
  running++;
  try {
    return await work();
  } finally {
    running--;
    queue.shift()?.();
  }
}

export function renderPdf(html: string, documentNumber: string): Promise<Buffer> {
  return inTurn(() => renderPdfNow(html, documentNumber));
}

async function renderPdfNow(html: string, documentNumber: string): Promise<Buffer> {
  if (customRenderer) return customRenderer(html, footer(documentNumber));
  let instance: Browser;
  try {
    instance = await getBrowser();
  } catch (error) {
    console.error(error);
    throw new HttpError(
      503,
      'PDF-ის შესაქმნელად საჭიროა Chromium. გაუშვი პროგრამა თავიდან (npm run dev) ან: node scripts/run.mjs playwright install chromium',
    );
  }
  // Offline: the document is self-contained (fonts and images are inlined), so nothing in it may
  // reach the network, whatever text ended up in it.
  const context = await instance.newContext({ offline: true });
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    // Wait until the embedded fonts are ready, so no text is drawn with a fallback font.
    await page.evaluate('document.fonts.ready.then(() => true)');
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: footer(documentNumber),
    });
    return Buffer.from(pdf);
  } finally {
    await context.close();
  }
}
