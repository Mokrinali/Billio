// Final walkthrough (block 11): node scripts/check-final.mjs
// A brand-new user on an empty database: company -> logo and requisites -> customer -> product ->
// invoice -> PDF -> email -> payment -> report. Then empty states, error messages and every page
// at phone widths. Uses its own throw-away database in .cache/final-check and its own ports,
// so it never touches real data. Screenshots go to .cache/screenshots/final.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { billioEnv, binEntry, root } from './env.mjs';

const API_PORT = 3102;
const CLIENT_PORT = 5175;
const BASE = `http://127.0.0.1:${CLIENT_PORT}`;
const API = `http://127.0.0.1:${API_PORT}/api`;

const checkDir = path.join(root, '.cache', 'final-check');
const shots = path.join(root, '.cache', 'screenshots', 'final');
fs.rmSync(checkDir, { recursive: true, force: true });
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(path.join(checkDir, 'data'), { recursive: true });
fs.mkdirSync(shots, { recursive: true });

const env = {
  ...billioEnv(),
  DATABASE_URL: 'file:' + path.join(checkDir, 'final.db').replace(/\\/g, '/'),
  BILLIO_DATA_DIR: path.join(checkDir, 'data'),
  BILLIO_BACKUP_DIR: path.join(checkDir, 'backups'),
  // The old-Billio search looks only here, never at the computer's real folders.
  BILLIO_OLD_SEARCH_ROOTS: path.join(checkDir, 'old-search'),
  PORT: String(API_PORT),
  BILLIO_API_PORT: String(API_PORT),
  BILLIO_CLIENT_PORT: String(CLIENT_PORT),
};
Object.assign(process.env, billioEnv());

const migrate = spawnSync(process.execPath, [binEntry('prisma'), 'migrate', 'deploy'], { cwd: path.join(root, 'server'), env, encoding: 'utf8' });
if (migrate.status !== 0) {
  console.error(migrate.stdout, migrate.stderr);
  process.exit(1);
}

const children = [
  spawn(process.execPath, [binEntry('tsx'), 'src/index.ts'], { cwd: path.join(root, 'server'), env, stdio: 'ignore' }),
  spawn(process.execPath, [binEntry('vite')], { cwd: path.join(root, 'client'), env, stdio: 'ignore' }),
];
const stopChildren = () => children.forEach((child) => child.kill());
process.on('exit', stopChildren);

async function waitUp(url) {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not start`);
}
await waitUp(`${API}/health`);
await waitUp(BASE + '/');

async function api(method, url, body) {
  const response = await fetch(API + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failures.push(message);
};
const note = (message) => console.log(`NOTE  ${message}`);
const visible = (locator, timeout = 5000) => locator.first().waitFor({ timeout }).then(() => true, () => false);

async function overflow(page) {
  return page.evaluate(() => {
    const wide = [];
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.table-scroll, .sidebar, dialog:not([open])')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && (rect.right > window.innerWidth + 0.5 || rect.left < -0.5)) wide.push(`${el.tagName.toLowerCase()}.${el.className}`);
    }
    return { scrollWidth: document.scrollingElement.scrollWidth, innerWidth: window.innerWidth, wide: wide.slice(0, 5) };
  });
}

/** Buttons, labels and headings whose text is cut off. */
async function clipped(page) {
  return page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('main button, main .button, main label, main h1, main h2, main .chip, main .status-badge, main .summary-card__amount')) {
      if (!el.checkVisibility()) continue;
      const style = getComputedStyle(el);
      if (el.closest('.visually-hidden') || style.textOverflow === 'ellipsis' || style.overflowX === 'visible') continue;
      if (el.scrollWidth > el.clientWidth + 1) out.push(`${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}"`);
    }
    return out.slice(0, 5);
  });
}

async function fillAndSave(scope, label, value) {
  const input = scope.getByLabel(label, { exact: true });
  await input.fill(value);
  await input.blur();
  await input.locator('xpath=ancestor::div[contains(@class,"field")][1]').getByText('შენახულია ✓').waitFor({ timeout: 5000 });
}

const year = new Date().getFullYear();
const { chromium } = await import('playwright');
const browser = await chromium.launch();
const errors = [];

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    // 4xx replies are expected: the walkthrough deliberately sends wrong input.
    if (message.type() === 'error' && !/status of 4\d\d/.test(message.text())) errors.push(message.text());
  });
  const dialog = page.locator('dialog[open]');
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });

  // ---------- 1. Before any company exists ----------
  const MENU_PAGES = [
    ['/invoices', 'ინვოისები'],
    ['/invoices/new', 'ახალი ინვოისი'],
    ['/quotes', 'კომერციული წინადადებები'],
    ['/customers', 'მყიდველები'],
    ['/products', 'პროდუქტები და სერვისები'],
    ['/reports', 'ანგარიშგება'],
  ];
  for (const [url, title] of MENU_PAGES) {
    await page.goto(BASE + url);
    await page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor();
    const ok = await visible(page.getByText('ჯერ დაამატე კომპანია'));
    check(ok && (await page.getByRole('link', { name: 'კომპანიის დამატება', exact: true }).isVisible()), `no company: ${url} asks to add a company first`);
    check(await page.getByRole('link', { name: 'ძველი Billio-დან გადმოტანა', exact: true }).isVisible(), `no company: ${url} offers bringing the old Billio's data over`);
  }
  await shot('01-no-company-invoices');

  // ---------- 2. Company, logo, requisites, bank account ----------
  await page.goto(BASE + '/invoices');
  await page.getByRole('link', { name: 'კომპანიის დამატება', exact: true }).click();
  await page.waitForURL('**/settings');
  await page.getByText('კომპანია ჯერ არ არის').waitFor();
  check(await page.locator('.card', { has: page.locator('.card__title', { hasText: /^სარეზერვო ასლი$/ }) }).isVisible(), 'no company: settings also offers restoring from a backup');
  await shot('02-no-company-settings');

  await page.getByRole('button', { name: '+ ახალი კომპანია' }).click();
  await dialog.getByLabel('კომპანიის სახელი').fill('შპს მზიური');
  await dialog.getByRole('button', { name: 'შექმნა' }).click();
  await page.locator('.card').getByLabel('კომპანიის სახელი', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.company-switcher__select')?.selectedOptions[0]?.text === 'შპს მზიური');
  check(true, 'path: company created and active');

  // Wrong company tax ID is refused with a clear message
  const companyTax = page.getByLabel('საიდენტიფიკაციო კოდი', { exact: true });
  await companyTax.fill('1234');
  await companyTax.blur();
  check(await visible(page.getByText('კოდი უნდა იყოს 9 ციფრი')), 'error: a 4-digit company tax ID is refused with an explanation');
  await fillAndSave(page, 'საიდენტიფიკაციო კოდი', '405 123 456');
  check((await companyTax.inputValue()) === '405123456', 'path: company tax ID saved (spaces removed)');
  await fillAndSave(page, 'მისამართი', 'თბილისი, ვაჟა-ფშაველას 71');
  await fillAndSave(page, 'ტელეფონი', '+995 555 12 34 56');
  await fillAndSave(page, 'ელფოსტა', 'info@mziuri.ge');
  await fillAndSave(page, 'ვებგვერდი', 'mziuri.ge');
  check(true, 'path: requisites saved field by field');

  const logoPage = await browser.newPage({ viewport: { width: 240, height: 80 } });
  await logoPage.setContent('<body style="margin:0"><div style="width:240px;height:80px;display:flex;align-items:center;justify-content:center;background:#fff;font:700 40px sans-serif;color:#1D3E7A">MZIURI</div></body>');
  const pngLogo = await logoPage.screenshot();
  await logoPage.close();
  const logoCard = page.locator('.card', { hasText: 'ლოგო ინვოისზე' });
  await logoCard.locator('input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: pngLogo });
  check(await visible(logoCard.locator('.image-upload__preview img')), 'path: logo uploaded and previewed');

  await page.getByRole('button', { name: '+ ანგარიშის დამატება' }).click();
  const bankForm = page.getByRole('form', { name: 'ახალი ანგარიში' });
  await bankForm.getByRole('button', { name: 'შენახვა' }).click();
  const bankEmptyError = await visible(bankForm.locator('.field__message--error, .banner--error'), 3000);
  check(bankEmptyError, 'error: an empty bank account form explains what is missing');
  await bankForm.getByLabel('ბანკი', { exact: true }).fill('სს საქართველოს ბანკი');
  await bankForm.getByLabel('ბანკის კოდი', { exact: true }).fill('BAGAGE22');
  await bankForm.getByLabel('IBAN', { exact: true }).fill('GE29NB0000000101904917');
  await bankForm.getByRole('button', { name: 'შენახვა' }).click();
  check(await visible(page.locator('.sub-card', { hasText: 'ძირითადი' })), 'path: bank account added as the default');
  await shot('03-settings-filled');
  const companyId = (await api('GET', '/settings')).activeCompanyId;

  // ---------- 3. Empty lists with a company ----------
  const EMPTY = [
    ['/invoices', 'ინვოისები ჯერ არ არის'],
    ['/quotes', 'წინადადებები ჯერ არ არის'],
    ['/customers', 'მყიდველები ჯერ არ არის'],
    ['/products', 'პროდუქტები ჯერ არ არის'],
    ['/reports', 'ამ პერიოდში ინვოისი არ არის'],
  ];
  for (const [url, text] of EMPTY) {
    await page.goto(BASE + url);
    const ok = await visible(page.locator('.empty-state'));
    const title = ok ? (await page.locator('.empty-state').first().innerText()).replace(/\s+/g, ' ').trim() : '(none)';
    check(ok && title.includes(text.split(' ')[0]), `empty: ${url} shows "${title}"`);
    await shot(`04-empty${url.replace(/\//g, '-')}`);
  }
  await page.goto(BASE + '/invoices/new');
  await page.locator('.lines__row[data-line]').first().waitFor();
  await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).focus();
  const offersNewCustomer = await visible(page.getByRole('option', { name: '+ ახალი მყიდველი' }), 3000);
  check(offersNewCustomer, 'empty: new invoice without customers offers "+ ახალი მყიდველი"');
  await page.keyboard.press('Escape');

  // ---------- 4. Customer ----------
  await page.goto(BASE + '/customers');
  await page.locator('.empty-state').getByRole('button').first().click().catch(async () => {
    await page.locator('.page-header__actions').getByRole('button', { name: '+ მყიდველის დამატება' }).click();
  });
  await dialog.getByRole('heading', { name: 'ახალი მყიდველი' }).waitFor();
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  check(await visible(dialog.getByText('სახელი სავალდებულოა')), 'error: customer without a name explains it');
  await dialog.getByLabel('სახელი', { exact: true }).fill('შპს ნიკორა');
  await dialog.getByLabel('საიდენტიფიკაციო კოდი').fill('20412');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  check(await visible(dialog.getByText('კოდი უნდა იყოს 9 ციფრი')), 'error: a short customer tax ID is explained');
  await dialog.getByLabel('საიდენტიფიკაციო კოდი').fill('204121212');
  await dialog.getByLabel('მისამართი').fill('თბილისი, დიდუბე');
  await dialog.getByLabel('ელფოსტა').fill('buh@nikora.example');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  check(await visible(page.locator('table.table tbody tr', { hasText: 'შპს ნიკორა' })), 'path: customer added');

  // ---------- 5. Product ----------
  await page.goto(BASE + '/products');
  await page.locator('.page-header__actions').getByRole('button', { name: '+ პროდუქტის დამატება' }).click();
  await dialog.getByLabel('დასახელება', { exact: true }).fill('ვებგვერდის მომსახურება');
  await dialog.getByLabel('ერთეული', { exact: true }).selectOption('საათი');
  await dialog.getByLabel('ფასი', { exact: true }).fill('-5');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  check(await visible(dialog.locator('.field__message--error')), `error: a negative price is refused (${await dialog.locator('.field__message--error').first().textContent().catch(() => '')})`);
  await dialog.getByLabel('ფასი', { exact: true }).fill('120');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  check(await visible(page.locator('table.table tbody tr', { hasText: '120.00 ₾' })), 'path: product added at 120.00 ₾');

  // ---------- 6. Invoice ----------
  await page.goto(BASE + '/invoices/new');
  await page.locator('.lines__row[data-line]').first().waitFor();
  const number = await page.getByLabel('ინვოისის ნომერი').inputValue();
  check(number.length > 0, `path: invoice number assigned automatically (${number})`);
  await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).fill('ნიკ');
  await page.getByRole('option', { name: /შპს ნიკორა/ }).click();
  await page.getByLabel('1. დასახელება').fill('ვებგ');
  await page.getByRole('option', { name: /ვებგვერდის მომსახურება/ }).click();
  await page.getByLabel('1. რაოდენობა').fill('10');
  check((await page.locator('[data-total="total"]').textContent()) === '1,200.00 ₾', 'path: invoice total 10 × 120.00 = 1,200.00 ₾');
  check(
    (await page.locator('[data-words="ka"]').textContent()) === 'ათას ორასი ლარი და 00 თეთრი',
    `path: amount in words (${await page.locator('[data-words="ka"]').textContent()})`,
  );
  await page.getByRole('button', { name: 'შენახვა', exact: true }).click();
  await page.waitForURL(/\/invoices\/\d+\/edit$/);
  await page.getByText(`ინვოისი შენახულია: № ${number}`).waitFor();
  check(true, `path: invoice ${number} saved`);
  const invoiceUrl = page.url().replace(BASE, '');
  const invoiceId = Number(invoiceUrl.match(/\d+/)[0]);
  await shot('05-invoice-saved');

  // ---------- 7. PDF ----------
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
  const pdfFile = path.join(checkDir, 'invoice.pdf');
  await download.saveAs(pdfFile);
  const pdf = fs.readFileSync(pdfFile);
  check(pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length > 20000, `path: PDF "${download.suggestedFilename()}" (${Math.round(pdf.length / 1024)} KB)`);
  check(pdf.includes('NotoSansGeorgian'), 'path: the Georgian font is embedded in the PDF');

  // ---------- 8. Email ----------
  await page.getByRole('button', { name: 'მეილით გაგზავნა' }).click();
  await dialog.getByLabel('სათაური').waitFor();
  check((await dialog.getByLabel('მიმღები').inputValue()) === 'buh@nikora.example', 'path: email dialog has the customer address');
  check((await dialog.getByLabel('ტექსტი', { exact: true }).inputValue()).includes('1,200.00 ₾'), 'path: email text has the amount');
  await dialog.getByRole('button', { name: 'გაგზავნა', exact: true }).click();
  const sendError = dialog.locator('.banner--error');
  const sendErrorShown = await visible(sendError, 15000);
  const sendErrorText = sendErrorShown ? await sendError.textContent() : '';
  check(sendErrorShown && /[ა-ჰ]/.test(sendErrorText), `email: without mail settings a clear message is shown ("${sendErrorText}")`);
  await shot('06-email-dialog');
  await dialog.getByRole('button', { name: 'გაუქმება' }).click();

  // ---------- 9. Payment ----------
  await page.getByRole('button', { name: 'გადახდის ჩანიშვნა' }).click();
  await dialog.getByLabel('თანხა', { exact: true }).waitFor();
  check((await dialog.getByLabel('თანხა', { exact: true }).inputValue()) === '1,200.00', 'path: payment dialog offers the full amount');
  await dialog.getByRole('button', { name: 'გადახდის ჩანიშვნა' }).click();
  check(await visible(dialog.getByText('ინვოისი სრულად არის გადახდილი.')), 'path: payment recorded, invoice fully paid');
  await dialog.getByRole('button', { name: 'დახურვა' }).click();
  await page.goto(BASE + '/invoices');
  const row = page.locator('.card table.table tbody tr', { hasText: number });
  check(await visible(row.locator('.status-badge', { hasText: 'გადახდილი' })), 'path: archive shows the invoice as paid');

  // ---------- 10. Report ----------
  await page.goto(BASE + '/reports');
  await page.locator('.report-currency').first().waitFor();
  const amounts = await page.locator('.summary-card__amount').allTextContents();
  check(amounts[0] === '1,200.00 ₾' && amounts[1] === '1,200.00 ₾' && amounts[2] === '0.00 ₾', `path: report sales / paid / unpaid = ${amounts.join(' / ')}`);
  check(await visible(page.locator('.card', { hasText: 'ტოპ 10 მყიდველი' }).getByText('შპს ნიკორა')), 'path: report lists the customer in the top 10');
  check(await visible(page.locator('.card', { hasText: 'ტოპ 10 პროდუქტი' }).getByText('ვებგვერდის მომსახურება')), 'path: report lists the product in the top 10');
  await shot('07-report');

  // ---------- 11. Error messages ----------
  for (const [url, text] of [
    ['/invoices/999999/edit', 'ვერ'],
    ['/quotes/999999/edit', 'ვერ'],
    ['/customers/999999', 'მყიდველი ვერ მოიძებნა'],
    ['/acts/999999', 'აქტი ვერ მოიძებნა'],
  ]) {
    await page.goto(BASE + url);
    const ok = await visible(page.locator('.empty-state', { hasText: text }));
    const shown = ok ? (await page.locator('.empty-state').first().innerText()).replace(/\s+/g, ' ') : '(nothing)';
    check(ok, `error: ${url} explains "${shown}"`);
  }
  await page.goto(BASE + '/no-such-page');
  await page.waitForURL('**/invoices');
  check(true, 'error: an unknown address goes back to the invoices');

  // Server stopped: the page should say so, not stay blank
  const offline = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await offline.route('**/api/**', (route) => route.abort('connectionrefused'));
  await offline.goto(BASE + '/invoices');
  const offlineShown = await visible(offline.locator('.empty-state, .banner--error'), 8000);
  const offlineText = offlineShown ? (await offline.locator('.empty-state, .banner--error').first().innerText()).replace(/\s+/g, ' ') : '';
  check(offlineShown && /[ა-ჰ]/.test(offlineText), `error: server not reachable -> "${offlineText}"`);
  await offline.screenshot({ path: path.join(shots, '08-server-offline.png') });
  await offline.close();

  // ---------- 12. Every page at phone widths ----------
  const quote = await api('POST', `/companies/${companyId}/quotes`, {
    number: null,
    date: new Date().toISOString().slice(0, 10),
    validUntil: null,
    customerId: (await api('GET', `/companies/${companyId}/customers`))[0].id,
    bankAccountId: null,
    currency: 'GEL',
    vatMode: 'INCLUDED',
    language: 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: '',
    deliveryTerms: '',
    note: '',
    items: [{ productId: null, name: 'დიზაინი', unit: 'სერვისი', quantity: 1000, unitPrice: 50000, discountType: null, discountValue: 0 }],
  }).catch((error) => (note(`quote via API: ${error.message}`), null));
  const act = await api('POST', `/invoices/${invoiceId}/act`, {}).catch((error) => (note(`act via API: ${error.message}`), null));
  const customerId = (await api('GET', `/companies/${companyId}/customers`))[0].id;

  const PHONE_PAGES = [
    '/invoices',
    '/invoices/new',
    invoiceUrl,
    '/quotes',
    '/quotes/new',
    ...(quote ? [`/quotes/${quote.id}/edit`] : []),
    ...(act ? [`/acts/${act.id}`] : []),
    '/customers',
    `/customers/${customerId}`,
    '/products',
    '/reports',
    '/settings',
  ];
  for (const width of [320, 375]) {
    const phone = await browser.newPage({ viewport: { width, height: 760 } });
    phone.on('pageerror', (error) => errors.push(String(error)));
    for (const url of PHONE_PAGES) {
      await phone.goto(BASE + url);
      await phone.waitForSelector('h1');
      await phone.waitForLoadState('networkidle');
      await phone.waitForTimeout(150);
      const result = await overflow(phone);
      const cut = await clipped(phone);
      check(
        result.scrollWidth <= result.innerWidth && result.wide.length === 0 && cut.length === 0,
        `phone ${width}px: ${url} fits (scrollWidth ${result.scrollWidth}) ${result.wide.join(' ')} ${cut.join(' ')}`,
      );
      if (width === 375) await phone.screenshot({ path: path.join(shots, `phone${url.replace(/\//g, '-')}.png`), fullPage: true });
    }
    await phone.close();
  }

  // Empty states at phone width: a second, empty company
  await api('POST', '/companies', { name: 'შპს ცარიელი' }).then((company) => api('PUT', '/settings/active-company', { companyId: company.id }));
  const phone = await browser.newPage({ viewport: { width: 320, height: 760 } });
  for (const [url] of EMPTY) {
    await phone.goto(BASE + url);
    await phone.locator('.empty-state').first().waitFor();
    const result = await overflow(phone);
    check(result.scrollWidth <= result.innerWidth && result.wide.length === 0, `phone 320px: empty ${url} fits ${result.wide.join(' ')}`);
    await phone.screenshot({ path: path.join(shots, `phone-empty${url.replace(/\//g, '-')}.png`), fullPage: true });
  }
  await phone.close();

  check(errors.length === 0, `no console errors ${errors.join(' | ')}`);
} finally {
  await browser.close();
  stopChildren();
}

console.log(failures.length === 0 ? '\nFinal walkthrough passed.' : `\n${failures.length} check(s) failed:\n- ${failures.join('\n- ')}`);
process.exit(failures.length === 0 ? 0 : 1);
