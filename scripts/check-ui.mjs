// Browser check of the whole app: npm run check:ui
// Starts its own server and client on separate ports with a throw-away database in .cache/ui-check,
// so it never touches real data and can run while `npm run dev` is running.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { billioEnv, binEntry, root } from './env.mjs';
import { header, mimeParts, startFakeSmtp } from './fake-smtp.mjs';

/** "2026-12-10" -> "10.12.2026" */
const isoToDisplay = (iso) => iso.split('-').reverse().join('.');

/** Today plus `offset` days, local time, as "2026-12-10". */
function localIsoDay(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const API_PORT = 3101;
const CLIENT_PORT = 5174;
const BASE = `http://127.0.0.1:${CLIENT_PORT}`;

const checkDir = path.join(root, '.cache', 'ui-check');
const shots = path.join(root, '.cache', 'screenshots');
fs.rmSync(checkDir, { recursive: true, force: true });
fs.mkdirSync(path.join(checkDir, 'data'), { recursive: true });
fs.mkdirSync(shots, { recursive: true });

const env = {
  ...billioEnv(),
  DATABASE_URL: 'file:' + path.join(checkDir, 'check.db').replace(/\\/g, '/'),
  BILLIO_DATA_DIR: path.join(checkDir, 'data'),
  BILLIO_BACKUP_DIR: path.join(checkDir, 'backups'),
  // The old-Billio search looks only here, never at the computer's real folders.
  BILLIO_OLD_SEARCH_ROOTS: path.join(checkDir, 'old-search'),
  PORT: String(API_PORT),
  BILLIO_API_PORT: String(API_PORT),
  BILLIO_CLIENT_PORT: String(CLIENT_PORT),
};
Object.assign(process.env, billioEnv());

const migrate = spawnSync(process.execPath, [binEntry('prisma'), 'migrate', 'deploy'], {
  cwd: path.join(root, 'server'),
  env,
  encoding: 'utf8',
});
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

async function waitFor(url) {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not start`);
}
await waitFor(`http://127.0.0.1:${API_PORT}/api/health`);
await waitFor(BASE + '/');

const { chromium } = await import('playwright');

const PAGES = [
  { label: 'ინვოისები', path: '/invoices', title: 'ინვოისები' },
  { label: 'ახალი ინვოისი', path: '/invoices/new', title: 'ახალი ინვოისი' },
  { label: 'წინადადებები', path: '/quotes', title: 'კომერციული წინადადებები' },
  { label: 'მყიდველები', path: '/customers', title: 'მყიდველები' },
  { label: 'პროდუქტები', path: '/products', title: 'პროდუქტები და სერვისები' },
  { label: 'ანგარიშგება', path: '/reports', title: 'ანგარიშგება' },
  { label: 'პარამეტრები', path: '/settings', title: 'პარამეტრები' },
];

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failures.push(message);
};

async function overflow(page) {
  return page.evaluate(() => {
    const doc = document.scrollingElement;
    const wide = [];
    for (const el of document.querySelectorAll('body *')) {
      // Content of a sideways-scrolling box is allowed to be wider; scrollWidth still catches leaks.
      if (el.closest('.table-scroll, .sidebar, dialog:not([open])')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && (rect.right > window.innerWidth + 0.5 || rect.left < -0.5)) {
        wide.push(`${el.tagName.toLowerCase()}.${el.className}`);
      }
    }
    return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth, wide: wide.slice(0, 5) };
  });
}

/** Types into a labelled auto-save field, leaves it, and waits for "saved". */
async function fillAndSave(scope, label, value) {
  const input = scope.getByLabel(label, { exact: true });
  await input.fill(value);
  await input.blur();
  const field = input.locator('xpath=ancestor::div[contains(@class,"field")][1]');
  await field.getByText('შენახულია ✓').waitFor({ timeout: 5000 });
}

const browser = await chromium.launch();
try {
  // ---------- Block 1: navigation and layout ----------
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  desktop.on('pageerror', (error) => errors.push(String(error)));
  desktop.on('console', (message) => {
    // 4xx replies are expected: the checks deliberately send invalid input.
    // 502 is the mail server refusing the deliberately wrong SMTP password (block 9).
    if (message.type() === 'error' && !/status of (4\d\d|502)/.test(message.text())) errors.push(message.text());
  });

  await desktop.goto(BASE + '/');
  await desktop.waitForURL('**/invoices');
  check(true, 'desktop: / opens and redirects to /invoices');

  for (const item of PAGES) {
    await desktop.getByRole('navigation').getByRole('link', { name: item.label, exact: true }).click();
    await desktop.waitForURL('**' + item.path);
    await desktop
      .getByRole('heading', { level: 1, name: item.title, exact: true })
      .waitFor({ timeout: 3000 })
      .catch(() => {});
    const heading = await desktop.getByRole('heading', { level: 1 }).textContent();
    check(heading === item.title, `desktop: menu "${item.label}" -> ${item.path}, heading "${heading}"`);
    const active = await desktop.locator('.nav-link--active').allTextContents();
    check(active.length === 1 && active[0] === item.label, `desktop: only "${item.label}" is highlighted`);
  }

  const sidebarWidth = await desktop.locator('.sidebar').evaluate((el) => el.getBoundingClientRect().width);
  check(sidebarWidth === 248, `desktop: sidebar width ${sidebarWidth}px`);
  const logo = await desktop.locator('.sidebar .brand__mark').evaluate((img) => img.complete && img.naturalWidth > 0);
  check(logo, 'desktop: logo image loaded');

  await desktop.goto(BASE + '/dev/components');
  await desktop.waitForSelector('.table');
  await desktop.evaluate(() => document.fonts.ready);
  const fonts = await desktop.evaluate(() => ({
    latin: document.fonts.check('14px "Noto Sans"', 'Invoice 123.45'),
    georgian: document.fonts.check('14px "Noto Sans Georgian"', 'ინვოისი'),
    logo: document.fonts.check('700 24px "Space Grotesk"', 'Billio'),
    body: getComputedStyle(document.body).fontFamily,
  }));
  check(fonts.latin && fonts.georgian && fonts.logo, `fonts loaded (${fonts.body})`);
  const heights = await desktop.evaluate(() =>
    [...document.querySelectorAll('main .button, main .control')]
      .filter((el) => el.checkVisibility())
      .map((el) => el.getBoundingClientRect().height),
  );
  check(heights.every((h) => h === 44), `buttons and fields are 44px high (${[...new Set(heights)].join(', ')})`);
  await desktop.screenshot({ path: path.join(shots, 'desktop-components.png'), fullPage: true });

  await desktop.getByRole('button', { name: 'წაშლა' }).click();
  check(await desktop.locator('dialog[open]').isVisible(), 'confirm dialog opens');
  await desktop.locator('dialog[open]').getByRole('button', { name: 'გაუქმება' }).click();
  check((await desktop.locator('dialog[open]').count()) === 0, 'confirm dialog closes');

  // ---------- Block 2: settings ----------
  const page = desktop;
  await page.goto(BASE + '/settings');
  await page.getByText('კომპანია ჯერ არ არის').waitFor();
  check(await page.getByRole('link', { name: '+ კომპანიის დამატება' }).isVisible(), 'settings: empty state and menu link to add a company');
  // A fresh install offers the old Billio's data at once (this check searches only its own empty folder).
  await page.getByText('ამ კომპიუტერზე ძველი Billio ვერ მოიძებნა').waitFor();
  check(await page.getByLabel('ან ჩაწერე ძველი Billio-ს საქაღალდე').isVisible(), 'settings: fresh install searches for the old Billio and offers a folder field');
  await page.screenshot({ path: path.join(shots, 'desktop-settings-empty.png'), fullPage: true });

  async function createCompany(name) {
    await page.getByRole('button', { name: '+ ახალი კომპანია' }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('კომპანიის სახელი').fill(name);
    await dialog.getByRole('button', { name: 'შექმნა' }).click();
    await dialog.waitFor({ state: 'detached' }).catch(() => {});
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    await page.locator('.card').getByLabel('კომპანიის სახელი', { exact: true }).waitFor();
    await page.waitForFunction((n) => document.querySelector('.company-switcher__select')?.selectedOptions[0]?.text === n, name);
  }

  // Empty name is rejected
  await page.getByRole('button', { name: '+ ახალი კომპანია' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'შექმნა' }).click();
  await page.locator('dialog[open]').getByText('სახელი სავალდებულოა').waitFor();
  check(true, 'settings: empty company name shows an error');
  await page.locator('dialog[open]').getByRole('button', { name: 'გაუქმება' }).click();

  // A neutral test logo (a picture of "ALFA"), so no Billio branding can end up on invoices by accident.
  const logoPage = await browser.newPage({ viewport: { width: 240, height: 80 } });
  await logoPage.setContent(
    '<body style="margin:0"><div style="width:240px;height:80px;display:flex;align-items:center;justify-content:center;background:#fff;font:700 40px sans-serif;color:#8A3209">ALFA</div></body>',
  );
  const pngLogo = await logoPage.screenshot();
  await logoPage.close();
  const svgLogo = fs.readFileSync(path.join(root, 'logo', 'billio-mark.svg'));

  // Company A
  await createCompany('შპს ალფა');
  check(true, 'settings: company A created and selected in the menu');
  await fillAndSave(page, 'საიდენტიფიკაციო კოდი', '404988554');
  await fillAndSave(page, 'მისამართი', 'თბილისი, აღმაშენებლის 129');
  await fillAndSave(page, 'ტელეფონი', '+995 32 2 35 72 72');
  check(true, 'settings: company A requisites saved one field at a time');

  const logoCard = page.locator('.card', { hasText: 'ლოგო ინვოისზე' });
  await logoCard.locator('input[type=file]').setInputFiles({ name: 'logo-a.png', mimeType: 'image/png', buffer: pngLogo });
  await logoCard.locator('.image-upload__preview img').waitFor();
  const logoA = await logoCard.locator('.image-upload__preview img').getAttribute('src');
  check(/company-\d+\/logo-\d+\.png$/.test(logoA ?? ''), `settings: company A PNG logo uploaded (${logoA})`);

  // Bad email and bad file are refused
  const email = page.getByLabel('ელფოსტა', { exact: true });
  await email.fill('not-an-email');
  await email.blur();
  await page.getByText('არასწორი ელფოსტა').waitFor({ timeout: 5000 });
  check(true, 'settings: invalid email shows an error under the field');
  await email.fill('');
  await email.blur();

  await logoCard.locator('input[type=file]').setInputFiles({ name: 'x.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') });
  await logoCard.getByText('ფაილი უნდა იყოს PNG, JPG ან SVG სურათი').waitFor();
  check(true, 'settings: wrong file type is refused');

  // Numbering preview
  const invoiceNumbering = () => page.locator('.card', { hasText: 'ინვოისის ნუმერაცია' });
  const prefix = invoiceNumbering().getByLabel('პრეფიქსი', { exact: true });
  await prefix.fill('INV-2026-');
  check((await invoiceNumbering().locator('.number-preview__value').textContent()) === 'INV-2026-0001', 'settings: number preview updates while typing');
  await prefix.blur();
  await fillAndSave(invoiceNumbering(), 'შემდეგი ნომერი', '132');
  check((await invoiceNumbering().locator('.number-preview__value').textContent()) === 'INV-2026-0132', 'settings: number preview after saving');
  // Yearly reset with a fixed year in the prefix would repeat numbers next year: refused, explained.
  const resetBox = invoiceNumbering().getByLabel('ნუმერაცია ყოველი წლის დასაწყისში განულდეს');
  await resetBox.check({ force: true }).catch(() => {});
  await invoiceNumbering().locator('.checkbox', { hasText: 'განულდეს' }).getByText('{YYYY}').waitFor();
  check(!(await resetBox.isChecked()), 'settings: yearly reset without {YYYY} is refused and explained');
  const year = new Date().getFullYear();
  await fillAndSave(invoiceNumbering(), 'პრეფიქსი', 'INV-{YYYY}-');
  check(
    (await invoiceNumbering().locator('.number-preview__value').textContent()) === `INV-${year}-0132`,
    'settings: {YYYY} in the prefix shows the current year',
  );
  await resetBox.check();
  await invoiceNumbering().locator('.checkbox', { hasText: 'განულდეს' }).getByText('შენახულია ✓').waitFor();
  check(true, 'settings: yearly reset saved');

  // Company B
  await createCompany('შპს ბეტა');
  check(
    (await page.getByLabel('საიდენტიფიკაციო კოდი', { exact: true }).inputValue()) === '',
    'settings: new company B starts with empty requisites',
  );
  await fillAndSave(page, 'საიდენტიფიკაციო კოდი', '205123456');
  await fillAndSave(page, 'ვებგვერდი', 'www.beta.ge');
  await logoCard.locator('input[type=file]').setInputFiles({ name: 'logo-b.svg', mimeType: 'image/svg+xml', buffer: svgLogo });
  await page.waitForFunction(() => /\.svg$/.test(document.querySelector('.image-upload__preview img')?.getAttribute('src') ?? ''));
  const logoB = await logoCard.locator('.image-upload__preview img').getAttribute('src');
  check(/company-\d+\/logo-\d+\.svg$/.test(logoB ?? '') && logoB !== logoA, `settings: company B SVG logo uploaded (${logoB})`);

  // Bank account for B: invalid IBAN first, then valid
  await page.getByRole('button', { name: '+ ანგარიშის დამატება' }).click();
  const form = page.getByRole('form', { name: 'ახალი ანგარიში' });
  await form.getByLabel('ბანკი', { exact: true }).fill('სს თიბისი ბანკი');
  await form.getByLabel('ბანკის კოდი', { exact: true }).fill('TBCBGE22');
  await form.getByLabel('IBAN', { exact: true }).fill('GE28NB0000000101904917');
  await form.getByRole('button', { name: 'შენახვა' }).click();
  await form.getByText('IBAN არასწორია').waitFor();
  check(true, 'settings: invalid IBAN shows an error');
  await form.getByLabel('IBAN', { exact: true }).fill('GE29 NB00 0000 0101 9049 17');
  await form.getByRole('button', { name: 'შენახვა' }).click();
  await page.locator('.sub-card', { hasText: 'ძირითადი' }).waitFor();
  check(true, 'settings: bank account added and marked as default');
  const accountCard = page.locator('.sub-card', { hasText: 'ძირითადი' });
  const linkField = accountCard.getByLabel('გადახდის ბმული (QR)', { exact: true });
  await linkField.fill('http://not-secure.example');
  await linkField.blur();
  await accountCard.getByText('https://-ით იწყება').waitFor();
  await linkField.fill('https://tbcbank.ge/qr/check');
  await linkField.blur();
  await accountCard.locator('.field', { hasText: 'გადახდის ბმული' }).getByText('შენახულია ✓').waitFor();
  check(true, 'settings: bank payment link for the QR refuses http and saves https');

  // Template, colour and defaults for B
  await page.getByText('ფერადი სათაურით').click();
  await page.locator('.template-options').getByText('შენახულია ✓').waitFor();
  await page.getByLabel('ვალუტა', { exact: true }).last().selectOption('USD');
  await page.locator('.field', { hasText: 'ვალუტა' }).last().getByText('შენახულია ✓').waitFor();
  check(true, 'settings: template and default currency saved');
  await page.screenshot({ path: path.join(shots, 'desktop-settings-b.png'), fullPage: true });

  // Switch back to A from the menu: nothing from B may appear
  await page.locator('.company-switcher__select').selectOption({ label: 'შპს ალფა' });
  await page.waitForFunction(() => document.querySelector('.page-header__subtitle')?.textContent?.startsWith('შპს ალფა'));
  await page.getByLabel('საიდენტიფიკაციო კოდი', { exact: true }).waitFor();
  const aTaxId = await page.getByLabel('საიდენტიფიკაციო კოდი', { exact: true }).inputValue();
  const aWebsite = await page.getByLabel('ვებგვერდი', { exact: true }).inputValue();
  const aLogo = await logoCard.locator('.image-upload__preview img').getAttribute('src');
  const aAccounts = await page.locator('.card', { hasText: 'საბანკო ანგარიშები' }).locator('.sub-card').count();
  const aTemplate = await page.locator('.template-option--selected').textContent();
  check(aTaxId === '404988554' && aWebsite === '', `switch to A: A's requisites shown (${aTaxId}, website "${aWebsite}")`);
  check(aLogo === logoA, 'switch to A: A\'s own logo shown');
  check(aAccounts === 0, `switch to A: B's bank account not shown (${aAccounts})`);
  check(aTemplate === 'კლასიკური', `switch to A: A keeps its own template (${aTemplate})`);
  check((await invoiceNumbering().locator('.number-preview__value').textContent()) === `INV-${new Date().getFullYear()}-0132`, 'switch to A: A keeps its own numbering');

  // Reload keeps the active company and data
  await page.reload();
  await page.getByLabel('საიდენტიფიკაციო კოდი', { exact: true }).waitFor();
  check(
    (await page.locator('.company-switcher__select').evaluate((s) => s.selectedOptions[0].text)) === 'შპს ალფა' &&
      (await page.getByLabel('საიდენტიფიკაციო კოდი', { exact: true }).inputValue()) === '404988554',
    'reload: active company and data persist',
  );
  await page.screenshot({ path: path.join(shots, 'desktop-settings-a.png'), fullPage: true });

  // Switch to B again
  await page.locator('.company-switcher__select').selectOption({ label: 'შპს ბეტა' });
  await page.waitForFunction(() => document.querySelector('.page-header__subtitle')?.textContent?.startsWith('შპს ბეტა'));
  await page.locator('.sub-card').first().waitFor();
  check(
    (await page.getByLabel('საიდენტიფიკაციო კოდი', { exact: true }).inputValue()) === '205123456' &&
      (await invoiceNumbering().locator('.number-preview__value').textContent()) === 'INV-0001',
    'switch to B: B\'s requisites and numbering shown',
  );

  // Delete company B (active) -> A becomes active
  await page.locator('.company-list__item', { hasText: 'შპს ბეტა' }).getByRole('button', { name: 'წაშლა' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'წაშლა' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.company-list__item').length === 1);
  check(
    (await page.locator('.company-switcher__select').evaluate((s) => s.selectedOptions[0].text)) === 'შპს ალფა',
    'delete B: A becomes active',
  );

  // ---------- Block 3: customers ----------
  await page.goto(BASE + '/customers');
  await page.getByText('მყიდველები ჯერ არ არის').waitFor();
  check(true, 'customers: empty state');

  const rows = () => page.locator('table.table tbody tr');
  const dialog = page.locator('dialog[open]');

  async function openNewCustomer() {
    await page.locator('.page-header__actions').getByRole('button', { name: '+ მყიდველის დამატება' }).click();
    await dialog.getByRole('heading', { name: 'ახალი მყიდველი' }).waitFor();
  }

  // Wrong tax ID is not saved
  await openNewCustomer();
  await dialog.getByLabel('სახელი', { exact: true }).fill('შპს ტოიოტა ცენტრი თეგეტა');
  await dialog.getByLabel('საიდენტიფიკაციო კოდი').fill('12345');
  await dialog.getByLabel('მისამართი').click();
  await dialog.getByText('კოდი უნდა იყოს 9 ციფრი').waitFor();
  check(true, 'customers: short tax ID shows an error under the field on leaving it');
  await dialog.getByLabel('საიდენტიფიკაციო კოდი').fill('40500646A');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.getByText('მხოლოდ ციფრებს').waitFor();
  check(await dialog.isVisible(), 'customers: tax ID with a letter is not saved, dialog stays open');

  await dialog.getByLabel('საიდენტიფიკაციო კოდი').fill('405006461');
  await dialog.getByLabel('მისამართი').fill('თბილისი, აღმაშენებლის 129');
  await dialog.getByLabel('ტელეფონი').fill('+995 32 2 00 00 00');
  await dialog.getByLabel('საკონტაქტო პირი').fill('გიორგი');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await rows().first().waitFor();
  check((await rows().count()) === 1, 'customers: valid customer saved and listed');

  // Same tax ID: warning, then save anyway
  await openNewCustomer();
  await dialog.getByLabel('სახელი', { exact: true }).fill('შპს ორეული');
  await dialog.getByLabel('საიდენტიფიკაციო კოდი').fill('405006461');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.getByText('ამ კოდით უკვე არის მყიდველი').waitFor();
  check((await rows().count()) === 1, 'customers: duplicate tax ID shows a warning and is not saved yet');
  await dialog.getByRole('button', { name: 'მაინც შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelectorAll('table.table tbody tr').length === 2);
  check(true, 'customers: duplicate saved after "save anyway"');

  await openNewCustomer();
  await dialog.getByLabel('სახელი', { exact: true }).fill('Wissol Petroleum');
  await dialog.getByLabel('საიდენტიფიკაციო კოდი').fill('01001012345');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelectorAll('table.table tbody tr').length === 3);
  check(true, 'customers: 11-digit personal number accepted');

  // Search with partial text
  const search = page.getByPlaceholder('ძებნა: სახელი ან ს/კ');
  async function searchFor(text, expected) {
    await search.fill(text);
    await page
      .waitForFunction(
        (n) => (n === 0 ? !!document.querySelector('.empty-state') : document.querySelectorAll('table.table tbody tr').length === n),
        expected,
        { timeout: 3000 },
      )
      .catch(() => {});
    const count = (await page.locator('.empty-state').count()) > 0 ? 0 : await rows().count();
    check(count === expected, `customers: search "${text}" -> ${count} (expected ${expected})`);
  }
  await searchFor('ტოიო', 1);
  await searchFor('0064', 2);
  await searchFor('wiss', 1);
  await searchFor('010 010', 1);
  await searchFor('ზზზ', 0);
  await search.fill('');
  await page.waitForFunction(() => document.querySelectorAll('table.table tbody tr').length === 3);

  // Edit from the list
  await rows().filter({ hasText: 'შპს ორეული' }).getByRole('button', { name: 'რედაქტირება' }).click();
  await dialog.getByRole('heading', { name: 'მყიდველის რედაქტირება' }).waitFor();
  check((await dialog.getByLabel('საიდენტიფიკაციო კოდი').inputValue()) === '405006461', 'customers: edit dialog is filled');
  await dialog.getByLabel('სახელი', { exact: true }).fill('შპს ორეული 2');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await rows().filter({ hasText: 'შპს ორეული 2' }).waitFor();
  check(true, 'customers: edit saved');

  // Customer page and delete (no invoices)
  await page.getByRole('link', { name: 'შპს ორეული 2' }).click();
  await page.getByRole('heading', { level: 1, name: 'შპს ორეული 2' }).waitFor();
  await page.getByText('ამ მყიდველს ინვოისები ჯერ არ აქვს').waitFor();
  check(true, 'customer page: details and empty invoice list');
  await page.locator('.page-header__actions').getByRole('button', { name: 'წაშლა' }).click();
  await dialog.getByRole('button', { name: 'წაშლა' }).click();
  await page.waitForURL('**/customers');
  await page.waitForFunction(() => document.querySelectorAll('table.table tbody tr').length === 2);
  check(true, 'customer page: customer without invoices deleted');

  // Archive and restore
  await page.getByRole('link', { name: 'Wissol Petroleum' }).click();
  await page.getByRole('heading', { level: 1, name: 'Wissol Petroleum' }).waitFor();
  const customerUrl = page.url().replace(BASE, '');
  await page.screenshot({ path: path.join(shots, 'desktop-customer.png'), fullPage: true });
  await page.getByRole('button', { name: 'დაარქივება' }).click();
  await dialog.getByRole('button', { name: 'დაარქივება' }).click();
  await page.getByText('დაარქივებული მყიდველი').waitFor();
  await page.getByRole('link', { name: '← მყიდველები' }).click();
  await page.waitForFunction(() => document.querySelectorAll('table.table tbody tr').length === 1);
  check(true, 'customers: archived customer hidden from the list');
  await page.getByLabel('დაარქივებულები').check();
  await page.waitForFunction(() => document.querySelector('table.table tbody tr')?.textContent?.includes('Wissol'));
  check(await page.locator('.pill', { hasText: 'დაარქივებული' }).isVisible(), 'customers: archived list shows it with a label');
  await page.getByLabel('დაარქივებულები').uncheck();
  await page.waitForFunction(() => document.querySelector('table.table tbody tr')?.textContent?.includes('ტოიოტა'));
  check((await page.locator('.pill', { hasText: 'დაარქივებული' }).count()) === 0, 'customers: back to the active list');
  await page.screenshot({ path: path.join(shots, 'desktop-customers.png'), fullPage: true });

  // ---------- Block 4: products ----------
  await page.goto(BASE + '/products');
  await page.getByText('პროდუქტები ჯერ არ არის').waitFor();
  check(true, 'products: empty state');
  const totalText = () => page.locator('.list-footer').textContent();

  // Add by hand: bad price first
  await page.locator('.page-header__actions').getByRole('button', { name: '+ პროდუქტის დამატება' }).click();
  await dialog.getByLabel('დასახელება', { exact: true }).fill('კონსულტაცია');
  await dialog.getByLabel('ერთეული', { exact: true }).selectOption('საათი');
  await dialog.getByLabel('ფასი', { exact: true }).fill('ბევრი');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.getByText('ფასი ვერ წავიკითხე').waitFor();
  check(true, 'products: unreadable price shows an error');
  await dialog.getByLabel('ფასი', { exact: true }).fill('150,50');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await rows().filter({ hasText: 'კონსულტაცია' }).waitFor();
  check((await rows().filter({ hasText: 'კონსულტაცია' }).textContent()).includes('150.50 ₾'), 'products: product added with price 150.50 ₾');

  await page.locator('.page-header__actions').getByRole('button', { name: '+ პროდუქტის დამატება' }).click();
  await dialog.getByLabel('დასახელება', { exact: true }).fill('ფილა');
  await dialog.getByLabel('ერთეული', { exact: true }).selectOption({ label: 'სხვა (ჩაწერე)' });
  await dialog.getByLabel('ერთეული (ჩაწერე)').fill('შეკვრა');
  await dialog.getByLabel('ფასი', { exact: true }).fill('42');
  await dialog.getByLabel('ვალუტა', { exact: true }).selectOption('EUR');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await rows().filter({ hasText: 'შეკვრა' }).waitFor();
  check((await rows().filter({ hasText: 'ფილა' }).textContent()).includes('42.00 €'), 'products: custom unit and currency saved');

  // Import a 50-row file with two broken rows
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');
  sheet.addRow(['დასახელება', 'ერთეული', 'ფასი', 'ვალუტა', 'დღგ', 'შენიშვნა']);
  for (let i = 1; i <= 50; i++) sheet.addRow([`მასალა ${String(i).padStart(2, '0')}`, 'კგ', i * 1.5, null, i % 2 ? null : 'ემატება', null]);
  sheet.addRow([null, 'ცალი', 5, null, null, null]);
  sheet.addRow(['ცუდი ფასი', 'ცალი', 'ძვირი', null, null, null]);
  const importFile = path.join(checkDir, 'import-50.xlsx');
  await workbook.xlsx.writeFile(importFile);

  await page.locator('.page-header__actions').getByRole('button', { name: 'იმპორტი' }).click();
  await dialog.getByRole('heading', { name: 'იმპორტი Excel-იდან' }).waitFor();
  await dialog.locator('input[aria-label="Excel ფაილის არჩევა"]').setInputFiles(importFile);
  await dialog
    .getByText('ახალი: 50')
    .waitFor({ timeout: 10000 })
    .catch(async (error) => {
      console.log('DIALOG:', await dialog.textContent());
      throw error;
    });
  check(await dialog.getByText('შეცდომა: 2').isVisible(), 'import: 50 new rows and 2 broken rows in the preview');
  check(
    (await dialog.getByText('სტრიქონი 52: დასახელება ცარიელია').isVisible()) && (await dialog.getByText(/სტრიქონი 53: ფასი ვერ წავიკითხე/).isVisible()),
    'import: broken rows listed with their Excel row numbers',
  );
  check((await dialog.getByLabel('დასახელება *').inputValue()) === '0', 'import: columns matched automatically');
  check((await totalText()) === 'სულ: 2', 'import: nothing saved before confirming');
  await page.screenshot({ path: path.join(shots, 'desktop-import-preview.png') });
  await dialog.getByRole('button', { name: 'იმპორტი (50)' }).click();
  await dialog.getByText('იმპორტი დასრულდა').waitFor();
  check(await dialog.getByText('დაემატა: 50').isVisible(), 'import: 50 products added');
  await dialog.getByRole('button', { name: 'დახურვა' }).click();
  await page.waitForFunction(() => document.querySelector('.list-footer')?.textContent === 'სულ: 52');
  check(true, 'products: list shows 52 products');

  // Export and import the same file back: everything unchanged
  const [exportDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'ექსპორტი' }).click()]);
  const exportFile = path.join(checkDir, exportDownload.suggestedFilename());
  await exportDownload.saveAs(exportFile);
  check(/^Billio-products-\d{4}-\d{2}-\d{2}\.xlsx$/.test(exportDownload.suggestedFilename()), `export: downloaded ${exportDownload.suggestedFilename()}`);
  await page.locator('.page-header__actions').getByRole('button', { name: 'იმპორტი' }).click();
  await dialog.locator('input[aria-label="Excel ფაილის არჩევა"]').setInputFiles(exportFile);
  await dialog.getByText('უცვლელი: 52').waitFor();
  check(
    (await dialog.getByText('ახალი: 0').isVisible()) && (await dialog.getByText('განახლდება: 0').isVisible()),
    'export -> import: all 52 rows unchanged',
  );
  check(await dialog.getByRole('button', { name: 'იმპორტი (0)' }).isDisabled(), 'export -> import: nothing to save');
  await dialog.getByRole('button', { name: 'გაუქმება' }).click();
  check((await totalText()) === 'სულ: 52', 'products: still 52 after the round trip');

  // Template
  await page.locator('.page-header__actions').getByRole('button', { name: 'იმპორტი' }).click();
  const [templateDownload] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('link', { name: 'ნიმუშის ჩამოტვირთვა' }).click()]);
  check(/products-template/.test(templateDownload.suggestedFilename()), `template: downloaded ${templateDownload.suggestedFilename()}`);
  await dialog.getByRole('button', { name: 'გაუქმება' }).click();

  // Search, edit, archive
  await page.getByPlaceholder('ძებნა დასახელებით').fill('მასალა 1');
  await page.waitForFunction(() => document.querySelector('.list-footer')?.textContent === 'სულ: 10');
  check(true, 'products: search "მასალა 1" finds 10');
  await page.getByPlaceholder('ძებნა დასახელებით').fill('');
  await page.waitForFunction(() => document.querySelector('.list-footer')?.textContent === 'სულ: 52');
  await page.getByRole('button', { name: 'კონსულტაცია' }).click();
  check((await dialog.getByLabel('ფასი', { exact: true }).inputValue()) === '150.50', 'products: edit dialog is filled');
  await dialog.getByLabel('ფასი', { exact: true }).fill('175');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => [...document.querySelectorAll('table.table tbody tr')].some((r) => r.textContent.includes('175.00 ₾')));
  check(true, 'products: price edited');
  await page.getByRole('button', { name: 'ფილა' }).click();
  await dialog.getByRole('button', { name: 'დაარქივება' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'დაარქივება' }).click();
  await page.waitForFunction(() => document.querySelector('.list-footer')?.textContent === 'სულ: 51');
  check(true, 'products: archived product hidden');
  await page.screenshot({ path: path.join(shots, 'desktop-products.png') });

  // ---------- Block 5: new invoice ----------
  // A delivery template first, so the invoice can pick it.
  await page.goto(BASE + '/settings');
  const termsCard = page.locator('.card', { hasText: 'გადახდისა და მიწოდების პირობების შაბლონები' });
  await termsCard.locator('section', { hasText: 'მიწოდების პირობები' }).getByRole('button', { name: '+ შაბლონის დამატება' }).click();
  await dialog.getByLabel('სათაური').fill('3 სამუშაო დღეში');
  await dialog.getByLabel('ტექსტი').fill('მიწოდება თანხის მიღებიდან 3 სამუშაო დღეში.');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await termsCard.getByText('3 სამუშაო დღეში').first().waitFor();
  check(true, 'settings: delivery term template added');

  const today = new Date();
  const todayText = `${String(today.getDate()).padStart(2, '0')}.${String(today.getMonth() + 1).padStart(2, '0')}.${year}`;
  const total = (name) => page.locator(`[data-total="${name}"]`).textContent();

  await page.goto(BASE + '/invoices/new');
  await page.getByRole('heading', { level: 1, name: 'ახალი ინვოისი' }).waitFor();
  await page.locator('.lines__row[data-line]').first().waitFor();
  const numberInput = page.getByLabel('ინვოისის ნომერი');
  check((await numberInput.inputValue()) === `INV-${year}-0132`, `invoice: next number shown (${await numberInput.inputValue()})`);
  check((await page.getByLabel(/^თარიღი/).inputValue()) === todayText, `invoice: today's date filled (${todayText})`);
  check(
    (await page.getByLabel('გადახდის პირობა: ტექსტი').inputValue()) === 'გადახდა ხორციელდება 100% ავანსით.',
    'invoice: default payment term filled in',
  );

  // Saving a finished invoice without a customer is refused
  await page.getByRole('button', { name: 'შენახვა', exact: true }).click();
  await page.getByText('აირჩიე მყიდველი სიიდან ან დაამატე ახალი').waitFor();
  check(true, 'invoice: a finished invoice needs a customer');

  // Customer from the list
  await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).fill('ტოიო');
  await page.getByRole('option', { name: /შპს ტოიოტა ცენტრი თეგეტა/ }).click();
  check(await page.getByText('ს/კ 405006461').isVisible(), 'invoice: customer picked from the list');

  // Line 1 typed by hand: the requirements example
  await page.getByLabel('1. დასახელება').fill('MP90 ECO XTREME 5 L');
  await page.getByLabel('1. ერთეული').fill('ცალი');
  await page.getByLabel('1. რაოდენობა').fill('8');
  await page.getByLabel('1. ფასი').fill('900.00');
  check((await page.getByLabel('1. ჯამი').textContent()) === '7,200.00 ₾', 'invoice: line total 8 × 900.00 = 7,200.00 ₾');
  check(
    (await total('net')) === '6,101.69 ₾' && (await total('vat')) === '1,098.31 ₾' && (await total('total')) === '7,200.00 ₾',
    'invoice: VAT included -> net 6,101.69, VAT 1,098.31, total 7,200.00',
  );
  check(
    (await page.locator('[data-words="ka"]').textContent()) === 'შვიდი ათას ორასი ლარი და 00 თეთრი',
    'invoice: amount in words "შვიდი ათას ორასი ლარი და 00 თეთრი"',
  );
  await page.getByLabel('დღგ', { exact: true }).selectOption('ADDED');
  check((await total('vat')) === '1,296.00 ₾' && (await total('total')) === '8,496.00 ₾', 'invoice: VAT added -> 1,296.00 + 7,200.00 = 8,496.00');
  await page.getByLabel('დღგ', { exact: true }).selectOption('NONE');
  check((await total('total')) === '7,200.00 ₾' && (await page.locator('[data-total="vat"]').count()) === 0, 'invoice: no VAT -> 7,200.00, no VAT rows');
  await page.getByLabel('დღგ', { exact: true }).selectOption('INCLUDED');

  // Line 2 from the product list, with a line discount
  await page.getByRole('button', { name: '+ პოზიციის დამატება' }).click();
  await page.getByLabel('2. დასახელება').fill('კონსულ');
  await page.getByRole('option', { name: /კონსულტაცია/ }).click();
  check(
    (await page.getByLabel('2. ერთეული').inputValue()) === 'საათი' && (await page.getByLabel('2. ფასი').inputValue()) === '175.00',
    'invoice: product picked -> unit and price filled',
  );
  await page.getByLabel('2. რაოდენობა').fill('2');
  await page.getByLabel('2. ფასდაკლება', { exact: true }).fill('10');
  check((await page.getByLabel('2. ჯამი').textContent()) === '315.00 ₾', 'invoice: line discount 10% -> 2 × 175 − 10% = 315.00');

  // Discount on the total
  await page.getByLabel('ფასდაკლება ჯამზე').fill('15');
  await page.getByLabel('ჯამის ფასდაკლების ტიპი').selectOption('AMOUNT');
  check(
    (await total('subtotal')) === '7,515.00 ₾' && (await total('discount')) === '−15.00 ₾' && (await total('total')) === '7,500.00 ₾',
    'invoice: subtotal 7,515.00 − 15.00 = 7,500.00',
  );
  check((await total('net')) === '6,355.93 ₾' && (await total('vat')) === '1,144.07 ₾', 'invoice: 7,500.00 -> net 6,355.93 + VAT 1,144.07');

  // Bad quantity blocks saving
  await page.getByRole('button', { name: '+ პოზიციის დამატება' }).click();
  await page.getByLabel('3. დასახელება').fill('ცუდი');
  await page.getByLabel('3. რაოდენობა').fill('ორი');
  await page.getByText('რიცხვი, მაქს. 3 ათწილადი').waitFor();
  await page.getByRole('button', { name: 'შენახვა', exact: true }).click();
  await page.getByText('გაასწორე მონიშნული ველები.').waitFor();
  check(page.url().endsWith('/invoices/new'), 'invoice: a line with a bad quantity blocks saving');
  await page.getByLabel('3. პოზიციის წაშლა').click();
  check((await page.locator('.lines__row[data-line]').count()) === 2, 'invoice: line deleted');

  // Move line 2 up
  await page.getByLabel('2. ზემოთ აწევა').click();
  check((await page.getByLabel('1. დასახელება').inputValue()) === 'კონსულტაცია', 'invoice: line moved up');

  // Languages
  await page.getByLabel('ინვოისის ენა').selectOption('EN');
  check(
    (await page.locator('[data-words="en"]').textContent()) === 'Seven thousand five hundred lari and 00 tetri' &&
      (await page.locator('[data-words="ka"]').count()) === 0,
    'invoice: English amount in words',
  );
  check((await page.locator('.preview__title').textContent()).startsWith('Invoice №'), 'invoice: preview in English');
  await page.getByLabel('ინვოისის ენა').selectOption('BILINGUAL');
  check((await page.locator('[data-words]').count()) === 2, 'invoice: bilingual shows both');
  await page.getByLabel('ინვოისის ენა').selectOption('KA');

  // Terms
  await page.getByLabel('მიწოდების პირობა', { exact: true }).selectOption({ label: '3 სამუშაო დღეში' });
  check(
    (await page.getByLabel('მიწოდების პირობა: ტექსტი').inputValue()) === 'მიწოდება თანხის მიღებიდან 3 სამუშაო დღეში.',
    'invoice: delivery template fills the text',
  );
  await page.getByLabel('გადახდის პირობა: ტექსტი').fill('გადახდა 5 დღეში.');
  await page.getByLabel(/^გადახდის ვადა/).fill('31.12.2026');
  await page.locator('.editor').getByLabel('შენიშვნა', { exact: true }).fill('თანხა მოიცავს ტრანსპორტირებას');

  // New customer from the invoice
  await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).fill('');
  await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).focus();
  await page.getByRole('option', { name: '+ ახალი მყიდველი' }).click();
  await dialog.getByLabel('სახელი', { exact: true }).fill('შპს ახალი მყიდველი');
  await dialog.getByLabel('საიდენტიფიკაციო კოდი').fill('206111222');
  await dialog.getByRole('button', { name: 'შენახვა' }).click();
  await dialog.waitFor({ state: 'hidden' });
  check((await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).inputValue()) === 'შპს ახალი მყიდველი', 'invoice: new customer added from the invoice and selected');
  await page.screenshot({ path: path.join(shots, 'desktop-invoice-new.png'), fullPage: true });

  // Save
  await page.getByRole('button', { name: 'შენახვა', exact: true }).click();
  await page.waitForURL(/\/invoices\/\d+\/edit$/);
  await page.getByText(`ინვოისი შენახულია: № INV-${year}-0132`).waitFor();
  check(true, `invoice: saved as INV-${year}-0132`);
  const invoiceUrl = page.url().replace(BASE, '');

  await page.reload();
  await page.getByRole('heading', { level: 1, name: `ინვოისი № INV-${year}-0132` }).waitFor();
  await page.locator('[data-total="total"]').waitFor();
  check(
    (await total('total')) === '7,500.00 ₾' &&
      (await page.locator('.lines__row[data-line]').count()) === 2 &&
      (await page.getByLabel('1. დასახელება').inputValue()) === 'კონსულტაცია' &&
      (await page.getByLabel(/^გადახდის ვადა/).inputValue()) === '31.12.2026' &&
      (await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).inputValue()) === 'შპს ახალი მყიდველი',
    'invoice: everything is there after reloading',
  );

  // Next invoice: next number; a used number typed by hand is refused
  await page.goto(BASE + '/invoices/new');
  await page.getByRole('heading', { level: 1, name: 'ახალი ინვოისი' }).waitFor();
  await page.waitForFunction((n) => document.querySelector('[aria-labelledby="number-label"]')?.value === n, `INV-${year}-0133`);
  check(true, `invoice: next one gets INV-${year}-0133`);
  await page.getByRole('button', { name: 'შეცვლა', exact: true }).click();
  await page.getByText('ხელით შეცვლილი ნომერი').waitFor();
  await page.getByLabel('ინვოისის ნომერი').fill(`INV-${year}-0132`);
  await page.getByRole('button', { name: 'მონახაზად შენახვა' }).click();
  await page.getByText('ეს ნომერი უკვე გამოყენებულია').first().waitFor();
  check(page.url().endsWith('/invoices/new'), 'invoice: a used number typed by hand is refused');
  await page.getByLabel('ინვოისის ნომერი').fill('ხელით-1');
  await page.getByRole('button', { name: 'მონახაზად შენახვა' }).click();
  await page.getByText('მონახაზი შენახულია: № ხელით-1').waitFor();
  check(true, 'invoice: an empty draft with a hand-typed number is saved');

  // ---------- Block 6: PDF and printing ----------
  await page.goto(BASE + invoiceUrl);
  await page.locator('[data-total="total"]').waitFor();
  const [pdfDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
  const pdfName = pdfDownload.suggestedFilename();
  check(pdfName === `Invoice_INV-${year}-0132_შპს ახალი მყიდველი.pdf`, `pdf: downloaded "${pdfName}"`);
  const pdfFile = path.join(checkDir, 'invoice-0132.pdf');
  await pdfDownload.saveAs(pdfFile);
  check(fs.readFileSync(pdfFile).subarray(0, 5).toString() === '%PDF-', 'pdf: the file is a PDF');
  await page.getByText(/PDF ჩამოიტვირთა/).waitFor();

  // Unsaved changes are saved before the PDF is made.
  // The invoice is already issued, so saving the change asks for confirmation first.
  check(await page.locator('p.notice', { hasText: 'ეს ინვოისი უკვე გამოწერილია' }).isVisible(), 'edit: an issued invoice shows a warning');
  await page.getByLabel('2. რაოდენობა').fill('9');
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  await page.locator('dialog[open]').getByRole('heading', { name: 'შევინახო ცვლილებები?' }).waitFor();
  check(true, 'edit: saving an issued invoice asks for confirmation');
  const [pdfAfterEdit] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('dialog[open]').getByRole('button', { name: 'შენახვა' }).click(),
  ]);
  await pdfAfterEdit.path();
  await page.reload();
  await page.locator('[data-total="total"]').waitFor();
  check((await page.getByLabel('2. რაოდენობა').inputValue()) === '9', 'pdf: unsaved changes were saved first');

  // A brand-new invoice: PDF saves it and then downloads.
  await page.goto(BASE + '/invoices/new');
  await page.locator('.lines__row[data-line]').first().waitFor();
  await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).fill('ტოიო');
  await page.getByRole('option', { name: /შპს ტოიოტა ცენტრი თეგეტა/ }).click();
  await page.getByLabel('1. დასახელება').fill('სერვისი');
  await page.getByLabel('1. ფასი').fill('100');
  const [newPdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
  check(/^Invoice_INV-\d{4}-0133_შპს ტოიოტა ცენტრი თეგეტა\.pdf$/.test(newPdf.suggestedFilename()), `pdf: new invoice saved and downloaded (${newPdf.suggestedFilename()})`);
  await page.waitForURL(/\/invoices\/\d+\/edit$/);

  // Print: only the invoice page goes to the printer (a hidden frame with the A4 document).
  await page.getByRole('button', { name: 'ბეჭდვა' }).click();
  const printFrame = page.frameLocator('iframe[data-print-frame]');
  await printFrame.locator('main.page').waitFor({ state: 'attached' });
  check(
    (await printFrame.locator('.title').textContent()).includes('ინვოისი') && (await printFrame.locator('nav, .sidebar, button').count()) === 0,
    'print: the print frame holds only the invoice, without menu or buttons',
  );

  // The real A4 document in a tab
  const [docPage] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('link', { name: 'სრული ზომით ნახვა' }).click()]);
  await docPage.waitForLoadState();
  check((await docPage.locator('.number').textContent()).includes('№'), 'document: opens full size in a new tab');
  await docPage.screenshot({ path: path.join(shots, 'document-screen.png'), fullPage: true });
  await docPage.close();

  // Render real PDFs to images with pdf.js: 1 and 40 lines, three languages, three templates.
  const api = async (method, url, body) => {
    const isBinary = body instanceof Uint8Array || Buffer.isBuffer(body);
    const response = await fetch(`http://127.0.0.1:${API_PORT}/api${url}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': isBinary ? 'application/octet-stream' : 'application/json' },
      body: body === undefined ? undefined : isBinary ? body : JSON.stringify(body),
    });
    return response.status === 204 ? null : response.json();
  };
  const companyId = (await api('GET', '/settings')).activeCompanyId;
  await api('PATCH', `/companies/${companyId}`, {
    address: 'თბილისი, დ. აღმაშენებლის 129',
    phone: '+995 32 2 35 72 72',
    email: 'info@alfa.ge',
    qrEnabled: true,
  });
  const bank = await api('POST', `/companies/${companyId}/bank-accounts`, {
    bankName: 'სს თიბისი ბანკი',
    bankCode: 'TBCBGE22',
    iban: 'GE29NB0000000101904917',
  });
  const toyota = (await api('GET', `/companies/${companyId}/customers`)).find((c) => c.name.includes('ტოიოტა'));
  await api(
    'PUT',
    `/companies/${companyId}/images/signature`,
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="220" height="70"><path d="M8 55 C40 5 70 70 100 30 S160 10 210 40" stroke="#1D3E7A" stroke-width="3" fill="none" stroke-linecap="round"/></svg>'),
  );
  await api(
    'PUT',
    `/companies/${companyId}/images/stamp`,
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140"><circle cx="70" cy="70" r="64" stroke="#1D3E7A" stroke-width="4" fill="none"/><circle cx="70" cy="70" r="44" stroke="#1D3E7A" stroke-width="2" fill="none"/><text x="70" y="76" font-size="16" text-anchor="middle" fill="#1D3E7A" font-family="sans-serif">ALFA</text></svg>'),
  );

  async function pdfInvoice(lineCount, language, template, extra = {}) {
    const first = { productId: null, name: 'MP90 ECO XTREME 5 L', unit: 'ცალი', quantity: 8000, unitPrice: 90000, discountType: null, discountValue: 0 };
    const items = [first];
    for (let i = 2; i <= lineCount; i++) {
      items.push({ ...first, name: `სამშენებლო მასალა ${i} — ცემენტი M400`, unit: 'კგ', quantity: 1000 * i, unitPrice: 1250, discountType: i % 5 === 0 ? 'PERCENT' : null, discountValue: i % 5 === 0 ? 500 : 0 });
    }
    const invoice = await api('POST', `/companies/${companyId}/invoices`, {
      status: 'SENT',
      number: null,
      // Relative to today: fixed dates drift into the archive's date-range check as time passes.
      date: localIsoDay(0),
      dueDate: localIsoDay(10),
      customerId: toyota.id,
      bankAccountId: bank.id,
      currency: extra.currency ?? 'GEL',
      vatMode: extra.vatMode ?? 'INCLUDED',
      language,
      discountType: null,
      discountValue: 0,
      paymentTerms: 'გადახდა ხორციელდება 100% ავანსით.',
      deliveryTerms: 'მიწოდება თანხის მიღებიდან 3 სამუშაო დღეში.',
      note: '',
      items,
    });
    return invoice.id;
  }

  // Template and signature are company settings read when the PDF is made, so each variant is
  // rendered while its own settings are active.
  const variants = [
    { name: 'ka-1-classic', id: await pdfInvoice(1, 'KA'), template: 'classic' },
    { name: 'ka-40-classic', id: await pdfInvoice(40, 'KA'), template: 'classic' },
    { name: 'en-1-minimal', id: await pdfInvoice(1, 'EN', null, { currency: 'USD', vatMode: 'ADDED' }), template: 'minimal' },
    { name: 'en-40-minimal', id: await pdfInvoice(40, 'EN'), template: 'minimal' },
    { name: 'bi-1-color-signed', id: await pdfInvoice(1, 'BILINGUAL'), template: 'color', signed: true },
    { name: 'bi-40-color', id: await pdfInvoice(40, 'BILINGUAL', null, { vatMode: 'NONE' }), template: 'color' },
  ];

  const renderer = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
  await renderer.goto(BASE + '/invoices');
  const pdfjsUrl = '/@fs/' + path.join(root, 'node_modules/pdfjs-dist/build/pdf.mjs').replace(/\\/g, '/');
  for (const variant of variants) {
    await api('PATCH', `/companies/${companyId}`, { invoiceTemplate: variant.template, autoInsertSignature: Boolean(variant.signed) });
    const pageCount = await renderer.evaluate(
      async ({ pdfjsUrl, url }) => {
        const pdfjs = await import(pdfjsUrl);
        pdfjs.GlobalWorkerOptions.workerSrc = pdfjsUrl.replace('pdf.mjs', 'pdf.worker.mjs');
        const data = await (await fetch(url)).arrayBuffer();
        const pdf = await pdfjs.getDocument({ data }).promise;
        document.body.innerHTML = '';
        document.body.style.background = '#888';
        for (let n = 1; n <= pdf.numPages; n++) {
          const pdfPage = await pdf.getPage(n);
          const viewport = pdfPage.getViewport({ scale: 1.5 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.dataset.page = String(n);
          canvas.style.display = 'block';
          canvas.style.margin = '8px';
          document.body.append(canvas);
          await pdfPage.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
        }
        return pdf.numPages;
      },
      { pdfjsUrl, url: `/api/invoices/${variant.id}/pdf` },
    );
    for (let n = 1; n <= pageCount; n++) {
      await renderer.locator(`canvas[data-page="${n}"]`).screenshot({ path: path.join(shots, `pdf-${variant.name}-p${n}.png`) });
    }
    const expectPages = variant.name.includes('-40-') ? pageCount >= 2 : pageCount === 1;
    check(expectPages, `pdf render: ${variant.name} -> ${pageCount} page(s)`);
  }
  await renderer.close();
  await api('PATCH', `/companies/${companyId}`, { invoiceTemplate: 'classic', autoInsertSignature: false });

  // ---------- Block 7: archive, statuses, payments ----------
  const isoDay = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const late = await api('POST', `/companies/${companyId}/invoices`, {
    status: 'SENT',
    number: 'LATE-1',
    date: isoDay(-10),
    dueDate: isoDay(-1),
    customerId: toyota.id,
    bankAccountId: null,
    currency: 'GEL',
    vatMode: 'NONE',
    language: 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: '',
    deliveryTerms: '',
    note: '',
    items: [{ productId: null, name: 'მომსახურება', unit: '', quantity: 1000, unitPrice: 120000, discountType: null, discountValue: 0 }],
  });

  await page.goto(BASE + '/invoices');
  const archiveRows = () => page.locator('.card table.table tbody tr');
  const rowOf = (number) => archiveRows().filter({ has: page.getByRole('link', { name: number, exact: true }) });
  await rowOf('LATE-1').waitFor();
  check((await rowOf('LATE-1').locator('.status-badge').textContent()) === 'ვადაგადაცილებული', 'archive: an invoice due yesterday shows as overdue');
  check((await page.locator('.summary-card--overdue .summary-card__amount').first().textContent()).includes('1,200.00 ₾'), 'archive: overdue card shows 1,200.00 ₾');
  check((await page.locator('.summary-card').count()) === 3, 'archive: three summary cards');

  // Partial payment, then the rest
  await page.getByRole('button', { name: 'LATE-1: მოქმედებები' }).click();
  await page.getByRole('menu').waitFor();
  await page.screenshot({ path: path.join(shots, 'desktop-actions-menu.png') });
  await page.getByRole('menuitem', { name: 'გადახდის ჩანიშვნა' }).click();
  await dialog.getByRole('heading', { name: 'გადახდები: № LATE-1' }).waitFor();
  check((await dialog.getByLabel('თანხა', { exact: true }).inputValue()) === '1,200.00', 'payment: the amount left is filled in');
  await dialog.getByLabel('თანხა', { exact: true }).fill('500');
  await dialog.getByRole('button', { name: 'გადახდის ჩანიშვნა' }).click();
  await dialog.locator('[data-remaining]').filter({ hasText: '700.00 ₾' }).waitFor();
  check(await dialog.locator('.payment-list__item').count() === 1, 'payment: partial payment recorded, 700.00 left');
  await dialog.getByLabel('თანხა', { exact: true }).fill('800');
  await dialog.getByRole('button', { name: 'გადახდის ჩანიშვნა' }).click();
  await dialog.getByText('თანხა აღემატება დარჩენილს').waitFor();
  check(true, 'payment: paying more than is left is refused');
  await dialog.getByLabel('თანხა', { exact: true }).fill('700');
  await dialog.getByRole('button', { name: 'გადახდის ჩანიშვნა' }).click();
  await dialog.getByText('ინვოისი სრულად არის გადახდილი.').waitFor();
  await dialog.getByRole('button', { name: 'დახურვა' }).click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.card table.table tbody tr')].some((r) => r.textContent.includes('LATE-1') && r.textContent.includes('გადახდილი')),
  );
  check(true, 'archive: after the payments the invoice is paid');

  // Search, status filter, date range, sorting
  const archiveSearch = page.getByPlaceholder('ძებნა: ნომერი, მყიდველი, თარიღი');
  await archiveSearch.fill('LATE');
  await page.waitForFunction(() => document.querySelector('.list-footer')?.textContent === 'სულ: 1');
  check(true, 'archive: search by number');
  await archiveSearch.fill('ახალი მყიდველი');
  await page.waitForFunction(() => document.querySelector('.list-footer')?.textContent === 'სულ: 1');
  check(true, 'archive: search by customer');
  await archiveSearch.fill('');
  await page.getByRole('button', { name: 'მონახაზი', exact: true }).click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.card table.table tbody tr .status-badge')].every((b) => b.textContent === 'მონახაზი'),
  );
  check(await page.getByRole('link', { name: 'ხელით-1', exact: true }).isVisible(), 'archive: status filter shows drafts only');
  await page.getByRole('button', { name: 'ყველა', exact: true }).click();
  await page.getByLabel('თარიღიდან').fill('01.01.2020');
  await page.getByLabel('თარიღამდე').fill(isoToDisplay(isoDay(-2)));
  await page.getByLabel('თარიღამდე').blur();
  // The drafts filter before this also shows one invoice, so wait for the right one, not just the count.
  const lateVisible = await page
    .getByRole('link', { name: 'LATE-1', exact: true })
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForFunction(() => document.querySelector('.list-footer')?.textContent === 'სულ: 1');
  check(lateVisible, 'archive: date range filter');
  await page.getByLabel('თარიღიდან').fill('');
  await page.getByLabel('თარიღიდან').blur();
  await page.getByLabel('თარიღამდე').fill('');
  await page.getByLabel('თარიღამდე').blur();
  await page.getByRole('button', { name: /^თანხა/ }).click();
  await page.waitForFunction(() => document.querySelector('th[aria-sort="descending"]')?.textContent?.startsWith('თანხა'));
  // The header changes at once; the re-sorted list arrives from the server a moment later.
  const sortedDesc = await page
    .waitForFunction(
      () => {
        const values = [...document.querySelectorAll('.card table.table tbody tr .amount-cell b')].map((b) => Number(b.textContent.replace(/[^\d.]/g, '')));
        return values.length > 1 && values.every((value, i) => i === 0 || values[i - 1] >= value);
      },
      null,
      { timeout: 5000 },
    )
    .then(() => true)
    .catch(() => false);
  const amountsDesc = await page.locator('.card table.table tbody tr .amount-cell b').allTextContents();
  check(sortedDesc, `archive: sorted by amount, largest first (${amountsDesc.slice(0, 3).join(', ')}…)`);
  await page.screenshot({ path: path.join(shots, 'desktop-archive.png'), fullPage: true });

  // Manual status change and delete from the menu
  const countBefore = Number((await page.locator('.list-footer').textContent()).replace(/\D/g, ''));
  await page.getByRole('button', { name: `INV-${year}-0133: მოქმედებები` }).click();
  await page.getByRole('menuitem', { name: 'მონიშნე გადახდილად' }).click();
  await page.getByText(`№ INV-${year}-0133: სტატუსი შეიცვალა`).waitFor();
  const markedPaid = await rowOf(`INV-${year}-0133`)
    .locator('.status-badge', { hasText: 'გადახდილი' })
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check(markedPaid, 'archive: marked paid by hand');
  await page.getByRole('button', { name: 'ხელით-1: მოქმედებები' }).click();
  await page.getByRole('menuitem', { name: 'წაშლა' }).click();
  await dialog.getByRole('button', { name: 'წაშლა' }).click();
  await page.getByText('ინვოისი № ხელით-1 წაიშალა').waitFor();
  // The list reloads after the message appears; wait for the row to go before counting.
  await page.getByRole('link', { name: 'ხელით-1', exact: true }).waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  check(
    Number((await page.locator('.list-footer').textContent()).replace(/\D/g, '')) === countBefore - 1 &&
      (await page.getByRole('link', { name: 'ხელით-1', exact: true }).count()) === 0,
    `archive: invoice deleted (${countBefore} -> ${(await page.locator('.list-footer').textContent()).replace(/\D/g, '')})`,
  );

  // Excel register
  const [registerDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Excel' }).click()]);
  check(/^Billio-invoices-\d{4}-\d{2}-\d{2}\.xlsx$/.test(registerDownload.suggestedFilename()), `archive: Excel register ${registerDownload.suggestedFilename()}`);

  // Duplicate: a copy with a new number and today's date
  await page.getByRole('button', { name: 'LATE-1: მოქმედებები' }).click();
  await page.getByRole('menuitem', { name: 'დუბლირება' }).click();
  await page.waitForURL(/\/invoices\/new\?from=\d+$/);
  await page.getByText('ასლი ინვოისიდან № LATE-1').waitFor();
  check(
    (await page.getByLabel(/^თარიღი/).inputValue()) === todayText &&
      (await page.getByLabel('1. დასახელება').inputValue()) === 'მომსახურება' &&
      (await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).inputValue()).includes('ტოიოტა'),
    'duplicate: same lines and customer, today\'s date',
  );
  check((await page.getByLabel(/^გადახდის ვადა/).inputValue()) === isoToDisplay(isoDay(9)), 'duplicate: same payment period (9 days)');
  await page.getByRole('button', { name: 'შენახვა', exact: true }).click();
  await page.waitForURL(/\/invoices\/\d+\/edit$/);
  await page.getByText(/ინვოისი შენახულია: № INV-\d{4}-\d{4}/).waitFor();
  check(true, `duplicate: saved with a new number`);

  // Status card and payments on the invoice page
  await page.getByRole('button', { name: 'გადახდის ჩანიშვნა' }).click();
  await dialog.getByRole('button', { name: 'გადახდის ჩანიშვნა' }).click();
  await dialog.getByText('ინვოისი სრულად არის გადახდილი.').waitFor();
  await dialog.getByRole('button', { name: 'დახურვა' }).click();
  await page.locator('.status-card .status-badge', { hasText: 'გადახდილი' }).waitFor();
  check(true, 'invoice page: payment recorded from the status card');

  // Customer page lists the customer's invoices
  await page.goto(BASE + '/customers');
  await page.getByRole('link', { name: 'შპს ტოიოტა ცენტრი თეგეტა' }).click();
  await page.locator('.card', { hasText: 'ინვოისები' }).getByRole('link', { name: 'LATE-1' }).waitFor();
  check(true, 'customer page: shows the customer\'s invoices');

  // ---------- Block 8: quote -> invoice -> act ----------
  await page.goto(BASE + '/quotes');
  await page.getByText('წინადადებები ჯერ არ არის').waitFor();
  check(true, 'quotes: empty state');
  await page.locator('.page-header__actions').getByRole('link', { name: '+ ახალი წინადადება' }).click();
  await page.getByRole('heading', { level: 1, name: 'ახალი კომერციული წინადადება' }).waitFor();
  await page.waitForFunction(() => document.querySelector('[aria-labelledby="number-label"]')?.value === 'QT-0001');
  check(await page.getByLabel(/^ძალაშია -მდე/).isVisible(), 'quote: own numbering QT-0001 and a "valid until" field');
  await page.getByRole('combobox', { name: 'მყიდველი', exact: true }).fill('ტოიო');
  await page.getByRole('option', { name: /შპს ტოიოტა ცენტრი თეგეტა/ }).click();
  await page.getByLabel('1. დასახელება').fill('MP90 ECO XTREME 5 L');
  await page.getByLabel('1. რაოდენობა').fill('8');
  await page.getByLabel('1. ფასი').fill('900');
  await page.getByLabel('დღგ', { exact: true }).selectOption('ADDED');
  await page.getByLabel(/^ძალაშია -მდე/).fill(isoToDisplay(isoDay(14)));
  check((await total('total')) === '8,496.00 ₾', 'quote: totals work like an invoice (8,496.00 ₾)');
  check((await page.locator('.preview__title').textContent()).startsWith('კომერციული წინადადება'), 'quote: preview says "კომერციული წინადადება"');
  await page.getByRole('button', { name: 'შენახვა', exact: true }).click();
  await page.waitForURL(/\/quotes\/\d+\/edit$/);
  await page.getByText('წინადადება შენახულია: № QT-0001').waitFor();
  check(true, 'quote: saved as QT-0001');

  const [quotePdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
  check(quotePdf.suggestedFilename() === 'Quote_QT-0001_შპს ტოიოტა ცენტრი თეგეტა.pdf', `quote: PDF ${quotePdf.suggestedFilename()}`);

  // One click: invoice with everything from the quote
  await page.getByRole('button', { name: 'ინვოისად გადაქცევა' }).click();
  await page.waitForURL(/\/invoices\/\d+\/edit$/);
  await page.getByText(/ინვოისი შეიქმნა წინადადებიდან: № INV-\d{4}-\d{4}/).waitFor();
  const convertedNumber = (await page.getByRole('heading', { level: 1 }).textContent()).replace('ინვოისი № ', '');
  check(
    (await total('total')) === '8,496.00 ₾' && (await page.getByLabel('1. დასახელება').inputValue()) === 'MP90 ECO XTREME 5 L',
    `quote -> invoice: ${convertedNumber} with the same lines and total`,
  );
  check(await page.locator('.linked-docs').getByRole('link', { name: '№ QT-0001' }).isVisible(), 'invoice page: shows the quote it came from');

  // One click: acceptance act from the invoice
  await page.getByRole('button', { name: 'მიღება-ჩაბარების აქტის შექმნა' }).click();
  await page.waitForURL(/\/acts\/\d+$/);
  await page.getByText('აქტი შეიქმნა: № ACT-0001').waitFor();
  check((await page.locator('[data-act-total]').textContent()) === '8,496.00 ₾', 'act: same total 8,496.00 ₾');
  check((await page.locator('[data-act-text]').textContent()).includes(convertedNumber), 'act: text names the invoice');
  const actUrl = page.url().replace(BASE, '');
  const [actPdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
  check(actPdf.suggestedFilename() === 'Act_ACT-0001_შპს ტოიოტა ცენტრი თეგეტა.pdf', `act: PDF ${actPdf.suggestedFilename()}`);
  await page.getByRole('button', { name: 'ბეჭდვა' }).click();
  await page.frameLocator('iframe[data-print-frame]').locator('main.page').waitFor({ state: 'attached' });
  check(true, 'act: print frame holds the act');

  await page.getByRole('link', { name: `№ ${convertedNumber}` }).click();
  await page.locator('.linked-docs').getByRole('link', { name: '№ ACT-0001' }).waitFor();
  check(true, 'invoice page: shows its act');
  await page.locator('.linked-docs').getByRole('link', { name: '№ QT-0001' }).click();
  await page.locator('.card', { hasText: 'ამ წინადადებიდან შეიქმნა' }).getByRole('link', { name: `ინვოისი № ${convertedNumber}` }).waitFor();
  check((await page.getByRole('button', { name: 'ინვოისად გადაქცევა' }).count()) === 0, 'quote page: shows the invoice made from it and cannot convert again');

  // The three PDFs side by side, rendered to images for review
  const quoteId = Number(page.url().match(/\/quotes\/(\d+)/)[1]);
  const actId = Number(actUrl.match(/\/acts\/(\d+)/)[1]);
  const convertedId = (await api('GET', `/companies/${companyId}/invoices?q=${encodeURIComponent(convertedNumber)}`))[0].id;
  const pdfRenderer = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
  await pdfRenderer.goto(BASE + '/invoices');
  const docTexts = {};
  for (const [name, url] of [
    ['quote', `/api/quotes/${quoteId}/pdf`],
    ['invoice', `/api/invoices/${convertedId}/pdf`],
    ['act', `/api/acts/${actId}/pdf`],
  ]) {
    docTexts[name] = await pdfRenderer.evaluate(
      async ({ pdfjsUrl, url }) => {
        const pdfjs = await import(pdfjsUrl);
        pdfjs.GlobalWorkerOptions.workerSrc = pdfjsUrl.replace('pdf.mjs', 'pdf.worker.mjs');
        const pdf = await pdfjs.getDocument({ data: await (await fetch(url)).arrayBuffer() }).promise;
        const pdfPage = await pdf.getPage(1);
        const viewport = pdfPage.getViewport({ scale: 1.5 });
        document.body.innerHTML = '';
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        document.body.append(canvas);
        await pdfPage.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
        const content = await pdfPage.getTextContent();
        return content.items.map((item) => item.str).join('').replace(/\s+/g, '');
      },
      { pdfjsUrl: '/@fs/' + path.join(root, 'node_modules/pdfjs-dist/build/pdf.mjs').replace(/\\/g, '/'), url },
    );
    await pdfRenderer.locator('canvas').screenshot({ path: path.join(shots, `pdf-chain-${name}.png`) });
  }
  await pdfRenderer.close();
  check(
    ['quote', 'invoice', 'act'].every((name) => docTexts[name].includes('8,496.00₾') && docTexts[name].includes('რვაათასოთხასოთხმოცდათექვსმეტილარიდა00თეთრი')),
    'quote, invoice and act PDFs all show 8,496.00 ₾ and the same amount in words',
  );

  // Act text template in settings
  await page.goto(BASE + '/settings');
  const actCard = page.locator('.card', { hasText: 'მიღება-ჩაბარების აქტის ტექსტი' });
  await actCard.getByLabel('ტექსტის შაბლონი').fill('{მყიდველი} ადასტურებს ინვოისის {ინვოისი} მიღებას.');
  await actCard.getByRole('button', { name: 'შენახვა' }).click();
  await actCard.getByText('შენახულია ✓').waitFor();
  check(true, 'settings: act text template saved');
  await page.reload();
  await page.locator('.card', { hasText: 'მიღება-ჩაბარების აქტის ტექსტი' }).getByLabel('ტექსტის შაბლონი').waitFor();
  check(
    (await page.locator('.card', { hasText: 'მიღება-ჩაბარების აქტის ტექსტი' }).getByLabel('ტექსტის შაბლონი').inputValue()).startsWith('{მყიდველი} ადასტურებს'),
    'settings: act text template kept after reload',
  );
  check(
    (await page.locator('.card', { hasText: 'კომერციული წინადადების ნუმერაცია' }).locator('.number-preview__value').textContent()) === 'QT-0002',
    'settings: quote numbering shows QT-0002 next',
  );

  // ---------- Block 9: email and reminders ----------
  const smtp = await startFakeSmtp({ user: 'billing@alfa.ge', password: 'სწორი პაროლი' });
  try {
    await page.goto(BASE + '/settings');
    const mailCard = page.locator('.card', { hasText: 'მეილის გაგზავნა' });
    await mailCard.getByLabel('SMTP სერვერი').waitFor();
    await fillAndSave(mailCard, 'SMTP სერვერი', '127.0.0.1');
    await fillAndSave(mailCard, 'პორტი', String(smtp.port));
    await fillAndSave(mailCard, 'მომხმარებელი', 'billing@alfa.ge');
    await fillAndSave(mailCard, 'პაროლი', 'არასწორი');
    check((await mailCard.getByLabel('პაროლი', { exact: true }).inputValue()) === '', 'email settings: password field empties after saving');
    check(
      (await mailCard.getByLabel('პაროლი', { exact: true }).getAttribute('placeholder')).includes('შენახულია'),
      'email settings: password shows only as "saved"',
    );

    // Wrong password: a clear message
    await mailCard.getByLabel('სატესტო მეილის მიმღები').fill('me@alfa.ge');
    await mailCard.getByRole('button', { name: 'სატესტო მეილის გაგზავნა' }).click();
    const testError = mailCard.locator('.banner--error');
    await testError.waitFor({ timeout: 15000 });
    check((await testError.textContent()).includes('მომხმარებელი ან პაროლი არ მიიღო'), `test email: wrong password explained (${await testError.textContent()})`);

    await fillAndSave(mailCard, 'პაროლი', 'სწორი პაროლი');
    await mailCard.getByRole('button', { name: 'სატესტო მეილის გაგზავნა' }).click();
    await mailCard.locator('.banner--success').waitFor({ timeout: 15000 });
    check(
      smtp.messages.length === 1 && header(smtp.messages[0].raw, 'Subject') === 'Billio: სატესტო მეილი',
      'test email: arrives at the test server',
    );
    await page.reload();
    await page.locator('.card', { hasText: 'მეილის გაგზავნა' }).getByLabel('SMTP სერვერი').waitFor();
    const mailCardAfter = page.locator('.card', { hasText: 'მეილის გაგზავნა' });
    check(
      (await mailCardAfter.getByLabel('პაროლი', { exact: true }).inputValue()) === '' &&
        (await mailCardAfter.getByText('შენახულია დაშიფრულად').isVisible()) &&
        !(await page.content()).includes('სწორი პაროლი'),
      'email settings: after reload the password is not on the page',
    );
    await mailCardAfter.screenshot({ path: path.join(shots, 'settings-email.png') });

    // Templates: English reminder shows the standard English text
    const templatesCard = page.locator('.card', { hasText: 'მეილის ტექსტები' });
    await templatesCard.getByLabel('რომელი წერილი').selectOption('REMINDER');
    await templatesCard.getByLabel('ენა', { exact: true }).selectOption('EN');
    check((await templatesCard.getByLabel('სათაური').inputValue()) === 'Reminder: invoice No. {ინვოისი}', 'email templates: English reminder text');
    await templatesCard.getByLabel('რომელი წერილი').selectOption('INVOICE');
    await templatesCard.getByLabel('ენა', { exact: true }).selectOption('KA');
    await templatesCard.getByLabel('სათაური').fill('ინვოისი {ინვოისი} — {გამყიდველი}');
    await templatesCard.getByRole('button', { name: 'შენახვა' }).click();
    await templatesCard.getByText('შენახულია ✓').waitFor();
    check(true, 'email templates: Georgian invoice subject saved');

    // Send the invoice made from the quote
    await page.goto(BASE + `/invoices/${convertedId}/edit`);
    await page.getByRole('button', { name: 'მეილით გაგზავნა' }).click();
    const sendDialog = page.locator('dialog[open]');
    await sendDialog.getByLabel('სათაური').waitFor();
    check(
      (await sendDialog.getByLabel('სათაური').inputValue()) === `ინვოისი ${convertedNumber} — ${(await api('GET', `/companies/${companyId}`)).name}`,
      'send dialog: subject filled from the saved template',
    );
    check((await sendDialog.getByLabel('ტექსტი', { exact: true }).inputValue()).includes('8,496.00 ₾'), 'send dialog: text has the amount');
    check(
      (await sendDialog.locator('.email-attachment a').textContent()) === `Invoice_${convertedNumber}_შპს ტოიოტა ცენტრი თეგეტა.pdf`,
      'send dialog: PDF attachment named',
    );
    await sendDialog.getByLabel('მიმღები').fill('buh@toyota.ge, wrong');
    await sendDialog.getByRole('button', { name: 'გაგზავნა' }).click();
    await sendDialog.getByText('არასწორი მისამართი: wrong').waitFor();
    check(true, 'send dialog: a wrong address is pointed out');
    await sendDialog.getByLabel('მიმღები').fill('buh@toyota.ge');
    await sendDialog.getByLabel('ტექსტი', { exact: true }).fill('გამარჯობა! გიგზავნით ინვოისს. (შეცვლილი ტექსტი)');
    await page.screenshot({ path: path.join(shots, 'email-send-dialog.png') });
    await sendDialog.getByRole('button', { name: 'გაგზავნა' }).click();
    await page.getByText('ინვოისი გაიგზავნა: buh@toyota.ge').waitFor({ timeout: 20000 });
    const sentMail = smtp.messages.at(-1);
    const sentParts = mimeParts(sentMail.raw);
    const sentPdf = sentParts.find((part) => part.contentType === 'application/pdf');
    check(
      sentMail.to.join() === 'buh@toyota.ge' &&
        sentParts.find((part) => part.contentType === 'text/plain').body.toString('utf8') === 'გამარჯობა! გიგზავნით ინვოისს. (შეცვლილი ტექსტი)' &&
        sentPdf?.body.subarray(0, 5).toString('latin1') === '%PDF-',
      'invoice email: edited text and a real PDF arrive',
    );
    await page.locator('.card', { hasText: 'გაგზავნილი მეილები' }).getByText('buh@toyota.ge').waitFor();
    check(await page.locator('.status-card').getByText('მეილით გაიგზავნა').isVisible(), 'invoice page: send date and email history shown');

    // Reminders on the invoices page
    const reminderInvoice = (offset) => ({
      status: 'SENT',
      number: null,
      date: isoDay(-20),
      dueDate: isoDay(offset),
      customerId: toyota.id,
      bankAccountId: null,
      currency: 'GEL',
      vatMode: 'NONE',
      language: 'KA',
      discountType: null,
      discountValue: 0,
      paymentTerms: '',
      deliveryTerms: '',
      note: '',
      items: [{ productId: null, name: 'მომსახურება', unit: '', quantity: 1000, unitPrice: 50000, discountType: null, discountValue: 0 }],
    });
    const soon = await api('POST', `/companies/${companyId}/invoices`, reminderInvoice(2));
    const overdueInvoice = await api('POST', `/companies/${companyId}/invoices`, reminderInvoice(-3));
    await page.goto(BASE + '/invoices');
    const soonList = page.locator('.reminder-list', { hasText: 'ვადა გადის 3 დღეში' });
    const overdueList = page.locator('.reminder-list--overdue');
    await soonList.waitFor();
    check(await soonList.getByText(`№ ${soon.number}`).isVisible(), 'reminders: invoice due in 2 days listed');
    check(
      (await overdueList.locator('.reminder-item', { hasText: `№ ${overdueInvoice.number}` }).textContent()).includes('3 დღით გადაცილებული'),
      'reminders: overdue invoice listed with days overdue',
    );
    check(smtp.messages.length === 2, 'reminders: nothing is sent by itself');
    await page.locator('.reminders').screenshot({ path: path.join(shots, 'reminders.png') });
    await overdueList.locator('.reminder-item', { hasText: `№ ${overdueInvoice.number}` }).getByRole('button', { name: 'შეხსენების გაგზავნა' }).click();
    const reminderDialog = page.locator('dialog[open]');
    await reminderDialog.getByLabel('სათაური').waitFor();
    check((await reminderDialog.getByLabel('სათაური').inputValue()) === `შეხსენება: ინვოისი № ${overdueInvoice.number}`, 'reminder: ready text');
    await reminderDialog.getByLabel('მიმღები').fill('buh@toyota.ge');
    await reminderDialog.getByRole('button', { name: 'გაგზავნა' }).click();
    await page.getByText(`შეხსენება გაიგზავნა: № ${overdueInvoice.number}, buh@toyota.ge`).waitFor({ timeout: 20000 });
    await overdueList.locator('.reminder-item', { hasText: `№ ${overdueInvoice.number}` }).getByText(/შეხსენება გაიგზავნა \d{2}\.\d{2}\.\d{4}/).waitFor();
    check(smtp.messages.length === 3 && header(smtp.messages[2].raw, 'Subject').startsWith('შეხსენება'), 'reminder: sent and marked in the list');
  } finally {
    await smtp.close();
  }

  // ---------- Block 10: reports and backups ----------
  await page.goto(BASE + '/reports');
  const gelSection = page.locator('.report-currency', { hasText: 'GEL' }).first();
  await gelSection.waitFor();
  check((await page.locator('.chip--active').textContent()) === 'ეს წელი', 'reports: this year is the default period');
  const reportData = await api('GET', `/companies/${companyId}/reports`);
  const gelReport = reportData.currencies.find((c) => c.currency === 'GEL');
  check(
    (await gelSection.locator('.summary-card').first().locator('.summary-card__amount').textContent()) ===
      new Intl.NumberFormat('en-US', { minimumFractionDigits: 2 }).format(gelReport.salesTotal / 100) + ' ₾',
    `reports: GEL sales total shown (${gelReport.salesTotal / 100})`,
  );
  check(
    (await page.locator('.report-currency').count()) === reportData.currencies.length,
    `reports: one section per currency (${reportData.currencies.map((c) => c.currency).join(', ')})`,
  );
  const bars = gelSection.locator('.sales-chart__bar');
  check((await bars.count()) > 0, 'reports: monthly bar chart drawn');
  const thisMonthColumn = gelSection.locator('.sales-chart rect').last();
  await thisMonthColumn.hover();
  const tooltip = gelSection.locator('.sales-chart__tooltip');
  await tooltip.waitFor();
  check((await tooltip.textContent()).includes(new Date().getFullYear().toString()), 'reports: hovering a month shows its amount');
  check(
    await gelSection.locator('.card', { hasText: 'ტოპ 10 მყიდველი' }).getByText('შპს ტოიოტა ცენტრი თეგეტა').isVisible(),
    'reports: top customers list',
  );
  check(await gelSection.locator('.card', { hasText: 'ტოპ 10 პროდუქტი' }).locator('tbody tr').count() > 0, 'reports: top products list');
  await page.screenshot({ path: path.join(shots, 'reports.png'), fullPage: true });

  const [xlsxDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Excel', exact: true }).click()]);
  check(xlsxDownload.suggestedFilename().endsWith('.xlsx'), `reports: Excel export downloads (${xlsxDownload.suggestedFilename()})`);
  const [reportPdfDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'PDF', exact: true }).click()]);
  const pdfPath = path.join(checkDir, 'report.pdf');
  await reportPdfDownload.saveAs(pdfPath);
  check(fs.readFileSync(pdfPath).subarray(0, 5).toString('latin1') === '%PDF-', 'reports: PDF export downloads');

  // A reversed period is pointed out instead of loading
  await page.getByLabel('დან').fill('31.12.2099');
  await page.getByLabel('დან').blur();
  await page.getByText('პერიოდის დასაწყისი დასასრულის შემდეგაა').waitFor();
  check(true, 'reports: reversed period explained');

  // Backup -> delete an invoice -> restore -> the invoice is back (the block check)
  await page.goto(BASE + '/settings');
  const backupCard = page.locator('.card', { has: page.locator('.card__title', { hasText: /^სარეზერვო ასლი$/ }) });
  await backupCard.locator('table.table').waitFor();
  check(await backupCard.getByRole('cell', { name: 'ავტომატური' }).first().isVisible(), 'backup: the day\'s automatic backup was made at start');
  check(
    (await backupCard.getByLabel('ასლების საქაღალდე').getAttribute('placeholder')) === path.join(checkDir, 'backups'),
    'backup: default folder shown',
  );
  await backupCard.getByRole('button', { name: 'ასლის შექმნა' }).click();
  await backupCard.getByText(/ასლი შეიქმნა: Billio-manual-/).waitFor();
  const manualRow = backupCard.locator('tbody tr', { hasText: 'ხელით' }).first();
  check(await manualRow.isVisible(), 'backup: manual backup listed');
  await backupCard.screenshot({ path: path.join(shots, 'settings-backup.png') });

  const victim = (await api('GET', `/companies/${companyId}/invoices`)).find((item) => item.id === convertedId);
  // The invoice has an act, which has to go first (the act quotes the invoice).
  await api('DELETE', `/acts/${actId}`);
  await api('DELETE', `/invoices/${convertedId}`);
  check(!(await api('GET', `/companies/${companyId}/invoices`)).some((item) => item.id === convertedId), `backup: invoice ${victim.number} deleted`);

  await manualRow.getByRole('button', { name: 'აღდგენა' }).click();
  const restoreDialog = page.locator('dialog[open]');
  await restoreDialog.getByText('ყველა მიმდინარე მონაცემი შეიცვლება').waitFor();
  await page.screenshot({ path: path.join(shots, 'backup-restore-confirm.png') });
  await restoreDialog.getByRole('button', { name: 'აღდგენა' }).click();
  await page.getByText(/მონაცემები აღდგა ასლიდან/).waitFor({ timeout: 20000 });
  check(
    (await api('GET', `/companies/${companyId}/invoices`)).some((item) => item.id === convertedId && item.number === victim.number),
    `backup: after restoring, invoice ${victim.number} is back`,
  );
  check((await api('GET', `/acts/${actId}`)).id === actId, 'backup: after restoring, its act is back too');
  const safetyListed = await backupCard
    .getByRole('cell', { name: 'აღდგენამდე' })
    .first()
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check(safetyListed, 'backup: the state before the restore was saved too');

  // ---------- Unsaved edits are not lost silently ----------
  await page.goto(BASE + '/invoices');
  await page.getByRole('link', { name: 'ახალი ინვოისი', exact: true }).click();
  await page.waitForURL(/\/invoices\/new$/);
  await page.getByLabel('1. დასახელება').fill('შეუნახავი პოზიცია');
  let question = '';
  page.once('dialog', (dialog) => {
    question = dialog.message();
    void dialog.dismiss();
  });
  await page.goBack();
  await page.waitForTimeout(300);
  check(question.includes('შეუნახავი ცვლილებები') && page.url().endsWith('/invoices/new'), 'unsaved edits: Back asks first, and "stay" keeps the form');
  check(
    (await page.getByLabel('1. დასახელება').inputValue()) === 'შეუნახავი პოზიცია',
    'unsaved edits: the typed text is still there',
  );
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('link', { name: 'მყიდველები', exact: true }).click();
  await page.waitForURL(/\/customers$/);
  check(true, 'unsaved edits: a menu link asks, and "leave" leaves');

  // Switching company would start a new invoice over: it asks too.
  if ((await api('GET', '/companies')).length < 2) {
    await api('POST', '/companies', { name: 'შპს მეორე კომპანია' });
    await api('PUT', '/settings/active-company', { companyId });
  }
  await page.reload();
  await page.getByRole('link', { name: 'ახალი ინვოისი', exact: true }).click();
  await page.waitForURL(/\/invoices\/new$/);
  await page.getByLabel('1. დასახელება').fill('შეუნახავი პოზიცია');
  const companySelect = page.getByLabel('კომპანია', { exact: true });
  const companyBefore = await companySelect.inputValue();
  const otherCompany = await companySelect.locator('option').evaluateAll((options, current) => options.map((o) => o.value).find((v) => v !== current), companyBefore);
  check(Boolean(otherCompany), 'unsaved edits: a second company exists to switch to');
  {
    question = '';
    page.once('dialog', (dialog) => {
      question = dialog.message();
      void dialog.dismiss();
    });
    await companySelect.selectOption(otherCompany);
    await page.waitForTimeout(300);
    check(
      question.includes('შეუნახავი ცვლილებები') &&
        (await companySelect.inputValue()) === companyBefore &&
        (await page.getByLabel('1. დასახელება').inputValue()) === 'შეუნახავი პოზიცია',
      'unsaved edits: switching company asks, and "stay" keeps the company and the text',
    );
  }
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('link', { name: 'ინვოისები', exact: true }).click();
  await page.waitForURL(/\/invoices$/);

  check(errors.length === 0, `desktop: no console errors ${errors.join(' | ')}`);

  // ---------- Phone widths ----------
  for (const width of [320, 375]) {
    const phone = await browser.newPage({ viewport: { width, height: 720 } });
    for (const item of [
      ...PAGES,
      { label: 'customer', path: customerUrl },
      { label: 'invoice', path: invoiceUrl },
      { label: 'components', path: '/dev/components' },
    ]) {
      await phone.goto(BASE + item.path);
      await phone.waitForSelector('h1');
      if (item.path === '/settings') await phone.locator('.number-preview').first().waitFor();
      if (item.path === '/reports') await phone.locator('.sales-chart').first().waitFor();
      if (item.path === '/customers' || item.path === '/products') await phone.locator('table.table').waitFor();
      if (item.path === customerUrl) await phone.locator('.details').waitFor();
      if (item.path === '/invoices/new' || item.path === invoiceUrl) await phone.locator('[data-total="total"]').waitFor();
      const result = await overflow(phone);
      check(
        result.scrollWidth <= result.innerWidth && result.wide.length === 0,
        `phone ${width}px: ${item.path} fits (scrollWidth ${result.scrollWidth}) ${result.wide.join(' ')}`,
      );
    }

    await phone.goto(BASE + '/invoices');
    const menuButton = phone.locator('.topbar__menu-button');
    check(await menuButton.isVisible(), `phone ${width}px: menu button visible, sidebar collapsed`);
    check(!(await phone.locator('.sidebar').isVisible()), `phone ${width}px: menu hidden until opened`);
    await menuButton.click();
    await phone.waitForTimeout(350);
    check(await phone.locator('.company-switcher__select').isVisible(), `phone ${width}px: company switcher in the menu`);
    await phone.getByRole('link', { name: 'მყიდველები', exact: true }).click();
    await phone.waitForURL('**/customers');
    await phone.waitForTimeout(350);
    check(!(await phone.locator('.sidebar').isVisible()), `phone ${width}px: menu navigates and closes`);

    if (width === 375) {
      await menuButton.click();
      await phone.waitForTimeout(350);
      await phone.screenshot({ path: path.join(shots, 'phone-menu-open.png') });
      await phone.goto(BASE + '/settings');
      await phone.locator('.number-preview').first().waitFor();
      await phone.screenshot({ path: path.join(shots, 'phone-settings.png'), fullPage: true });
      await phone.goto(BASE + '/customers');
      await phone.locator('table.table').waitFor();
      await phone.screenshot({ path: path.join(shots, 'phone-customers.png'), fullPage: true });
      await phone.goto(BASE + customerUrl);
      await phone.locator('.details').waitFor();
      await phone.screenshot({ path: path.join(shots, 'phone-customer.png'), fullPage: true });
      await phone.goto(BASE + '/customers');
      await phone.locator('table.table').waitFor();
      await phone.getByRole('button', { name: '+ მყიდველის დამატება' }).first().click();
      await phone.locator('dialog[open]').waitFor();
      await phone.screenshot({ path: path.join(shots, 'phone-customer-dialog.png') });
      await phone.goto(BASE + '/products');
      await phone.locator('table.table').waitFor();
      await phone.screenshot({ path: path.join(shots, 'phone-products.png') });
      await phone.getByRole('button', { name: 'იმპორტი', exact: true }).click();
      await phone.locator('dialog[open] input[aria-label="Excel ფაილის არჩევა"]').setInputFiles(importFile);
      await phone.locator('dialog[open]').getByText('განახლდება:').waitFor();
      const dialogOverflow = await phone.evaluate(() => {
        const dlg = document.querySelector('dialog[open]');
        return dlg.scrollWidth <= dlg.clientWidth + 1;
      });
      check(dialogOverflow, 'phone 375px: import dialog fits the screen width');
      await phone.screenshot({ path: path.join(shots, 'phone-import.png') });
      await phone.goto(BASE + invoiceUrl);
      await phone.locator('[data-total="total"]').waitFor();
      await phone.screenshot({ path: path.join(shots, 'phone-invoice.png'), fullPage: true });
    }
    await phone.close();
  }
} finally {
  await browser.close();
  stopChildren();
}

console.log(failures.length === 0 ? '\nAll UI checks passed.' : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
