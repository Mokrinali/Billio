// Opens the built desktop app (desktop/stage) with a throw-away data folder and checks it works:
//   node desktop/build.mjs --no-installer && node desktop/check.mjs
// The window shows Billio, a company can be created, an invoice saved, its PDF made by Electron
// (with the Georgian font), and the data lands in the given folder, not in the user's.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { root } from '../scripts/env.mjs';

// Electron and its build tools are installed in desktop/node_modules (not in the main project).
const require = createRequire(path.join(root, 'desktop', 'package.json'));
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.cache', 'ms-playwright');
const { chromium } = require('playwright');

const userData = path.join(root, '.cache', 'desktop-check');
const shots = path.join(root, '.cache', 'screenshots', 'desktop');
fs.rmSync(userData, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failures.push(message);
};

// Electron is started directly and Playwright attaches over the Chromium debugging port (its own
// Electron launcher cannot start the process on some locked-down Windows computers).
const executablePath = path.join(path.dirname(require.resolve('electron/package.json')), 'dist', 'electron.exe');
const DEBUG_PORT = 9333;
// --packaged checks the built app (desktop/dist/win-unpacked/Billio.exe) instead of the stage.
const packaged = process.argv.includes('--packaged');
// Copied out of the project first: run from inside it, Node would find missing packages in the
// project's own node_modules higher up, and a broken installer would pass.
const packagedCopy = path.join(os.tmpdir(), 'billio-packaged-check');
if (packaged) {
  fs.rmSync(packagedCopy, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'desktop', 'dist', 'win-unpacked'), packagedCopy, { recursive: true });
}
const electronProcess = spawn(
  packaged ? path.join(packagedCopy, 'Billio.exe') : executablePath,
  packaged ? [`--remote-debugging-port=${DEBUG_PORT}`] : [`--remote-debugging-port=${DEBUG_PORT}`, path.join(root, 'desktop', 'stage')],
  {
  env: { ...process.env, BILLIO_USER_DATA: userData, BILLIO_PORT: '3720' },
  stdio: 'ignore',
});
async function waitForDebugger() {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Electron did not open its debugging port');
}
await waitForDebugger();
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG_PORT}`);
const app = { close: async () => { await browser.close().catch(() => {}); electronProcess.kill(); } };
try {
  let window;
  for (let i = 0; i < 120 && !window; i++) {
    window = browser.contexts().flatMap((context) => context.pages()).find((page) => page.url().startsWith('http://127.0.0.1:3720'));
    if (!window) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!window) throw new Error('The Billio window did not appear');
  await window.waitForLoadState('domcontentloaded');
  await window.getByRole('heading', { level: 1 }).waitFor({ timeout: 30000 });
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  check((await window.title()) === `Billio ${version}`, `window title is "Billio ${version}" (${await window.title()})`);
  check(window.url().startsWith('http://127.0.0.1:3720/'), `app served from the built-in server (${window.url()})`);
  check(fs.existsSync(path.join(userData, 'data', 'billio.db')), 'database created in the app data folder');
  await window.screenshot({ path: path.join(shots, 'start.png') });

  // A company, a customer and an invoice through the API of the running app.
  const api = (method, url, body) =>
    window.evaluate(
      async ({ method, url, body }) => {
        const response = await fetch('/api' + url, {
          method,
          headers: body ? { 'Content-Type': 'application/json' } : {},
          body: body ? JSON.stringify(body) : undefined,
        });
        return { status: response.status, body: await response.json().catch(() => null) };
      },
      { method, url, body },
    );
  const company = (await api('POST', '/companies', { name: 'GRAVITA' })).body;
  const customer = (await api('POST', `/companies/${company.id}/customers`, { name: 'შპს ალფა ტრეიდი', taxId: '405611223' })).body;
  const today = new Date().toISOString().slice(0, 10);
  const invoice = await api('POST', `/companies/${company.id}/invoices`, {
    status: 'SENT', number: null, date: today, dueDate: null, customerId: customer.id, bankAccountId: null,
    currency: 'GEL', vatMode: 'INCLUDED', language: 'KA', discountType: null, discountValue: 0,
    paymentTerms: '', deliveryTerms: '', note: '',
    items: [{ productId: null, name: 'ვებგვერდის დამზადება', unit: 'სერვისი', quantity: 1000, unitPrice: 250000, discountType: null, discountValue: 0 }],
  });
  check(invoice.status === 201, `invoice saved (${invoice.status})`);

  // The PDF is made by Electron itself.
  const pdf = await window.evaluate(async (id) => {
    const response = await fetch(`/api/invoices/${id}/pdf`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { status: response.status, size: bytes.length, base64: btoa(binary) };
  }, invoice.body.id);
  const pdfBytes = Buffer.from(pdf.base64, 'base64');
  fs.writeFileSync(path.join(shots, 'invoice.pdf'), pdfBytes);
  check(pdf.status === 200 && pdfBytes.subarray(0, 5).toString() === '%PDF-' && pdf.size > 20000, `PDF made by Electron (${pdf.status}, ${pdf.size} bytes)`);
  // Its text: Georgian content, the amount, and the page footer with the invoice number.
  const { getDocument } = await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs', { paths: [path.join(root, 'server')] })).href);
  const documentPdf = await getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: false }).promise;
  const page = await documentPdf.getPage(1);
  // Words are separate pieces in a PDF: join them and collapse the spaces between.
  const text = (await page.getTextContent()).items.map((item) => item.str).join(' ').replace(/\s+/g, ' ');
  check(text.includes('ვებგვერდის დამზადება') && text.includes('GRAVITA'), 'PDF has the Georgian text and the seller');
  check(text.includes('2,500.00'), 'PDF has the amount');
  check(/INV-0001\s*·\s*1\s*\/\s*1/.test(text), `PDF footer with number and page (${(text.match(/INV-0001[^A-Za-z]{0,12}/) ?? [''])[0].trim()})`);
  const { width, height } = page.getViewport({ scale: 1 });
  check(Math.round(width) === 595 && Math.round(height) === 842, `PDF page is A4 (${Math.round(width)}×${Math.round(height)})`);

  await window.reload();
  await window.getByRole('heading', { level: 1 }).waitFor();
  await window.screenshot({ path: path.join(shots, 'invoices.png') });
  await window.goto(window.url().replace(/\/[^/]*$/, '') + `/invoices/${invoice.body.id}/edit`);
  await window.getByText('ვებგვერდის დამზადება').first().waitFor({ timeout: 15000 }).catch(() => {});
  await window.screenshot({ path: path.join(shots, 'invoice.png') });
  check(fs.existsSync(path.join(userData, 'logs', 'billio.log')), 'log written in the app data folder');

  // Only the app's own window may use the server: another program on this computer is refused.
  const outside = await fetch('http://127.0.0.1:3720/api/companies').catch(() => null);
  check(outside?.status === 403, `another program is refused (${outside?.status})`);
  // After an update the window must load the new screens: index.html is never taken from the cache,
  // and an asset that does not exist is a 404, not index.html.
  const caching = await window.evaluate(async () => {
    const page = await fetch('/');
    const missing = await fetch('/assets/does-not-exist.js');
    return { index: page.headers.get('cache-control'), missing: missing.status };
  });
  check(caching.index === 'no-cache', `index.html is not cached (${caching.index})`);
  check(caching.missing === 404, `a missing asset is a 404 (${caching.missing})`);
} finally {
  await app.close();
}

console.log(failures.length === 0 ? '\nDesktop check passed.' : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
