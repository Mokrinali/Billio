// Browser check of the whole app: npm run check:ui
// Starts its own server and client on separate ports with a throw-away database in .cache/ui-check,
// so it never touches real data and can run while `npm run dev` is running.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { billioEnv, binEntry, root } from './env.mjs';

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
  { label: 'მყიდველები', path: '/customers', title: 'მყიდველები' },
  { label: 'პროდუქტები', path: '/products', title: 'პროდუქტები და სერვისები' },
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
      if (el.closest('.table-scroll') || el.closest('.sidebar') || el.closest('dialog:not([open])')) continue;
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
    // 400/404/409 replies are expected: the checks deliberately send invalid input.
    if (message.type() === 'error' && !/status of 4\d\d/.test(message.text())) errors.push(message.text());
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

  const pngLogo = await page.screenshot({ clip: { x: 0, y: 0, width: 120, height: 60 } });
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
  const prefix = page.getByLabel('პრეფიქსი', { exact: true });
  await prefix.fill('INV-2026-');
  check((await page.locator('.number-preview__value').textContent()) === 'INV-2026-0001', 'settings: number preview updates while typing');
  await prefix.blur();
  await fillAndSave(page, 'შემდეგი ნომერი', '132');
  check((await page.locator('.number-preview__value').textContent()) === 'INV-2026-0132', 'settings: number preview after saving');
  await page.getByLabel('ნუმერაცია ყოველი წლის დასაწყისში განულდეს').check();
  await page.locator('.checkbox', { hasText: 'განულდეს' }).getByText('შენახულია ✓').waitFor();
  check(true, 'settings: yearly reset saved');
  const year = new Date().getFullYear();
  await fillAndSave(page, 'პრეფიქსი', 'INV-{YYYY}-');
  check(
    (await page.locator('.number-preview__value').textContent()) === `INV-${year}-0132`,
    'settings: {YYYY} in the prefix shows the current year',
  );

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
  const aAccounts = await page.locator('.sub-card').count();
  const aTemplate = await page.locator('.template-option--selected').textContent();
  check(aTaxId === '404988554' && aWebsite === '', `switch to A: A's requisites shown (${aTaxId}, website "${aWebsite}")`);
  check(aLogo === logoA, 'switch to A: A\'s own logo shown');
  check(aAccounts === 0, `switch to A: B's bank account not shown (${aAccounts})`);
  check(aTemplate === 'კლასიკური', `switch to A: A keeps its own template (${aTemplate})`);
  check((await page.locator('.number-preview__value').textContent()) === `INV-${new Date().getFullYear()}-0132`, 'switch to A: A keeps its own numbering');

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
      (await page.locator('.number-preview__value').textContent()) === 'INV-0001',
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
  check(await page.getByText('ამ მყიდველს ინვოისები ჯერ არ აქვს').isVisible(), 'customer page: details and empty invoice list');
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

  check(errors.length === 0, `desktop: no console errors ${errors.join(' | ')}`);

  // ---------- Phone widths ----------
  for (const width of [320, 375]) {
    const phone = await browser.newPage({ viewport: { width, height: 720 } });
    for (const item of [...PAGES, { label: 'customer', path: customerUrl }, { label: 'components', path: '/dev/components' }]) {
      await phone.goto(BASE + item.path);
      await phone.waitForSelector('h1');
      if (item.path === '/settings') await phone.locator('.number-preview').waitFor();
      if (item.path === '/customers') await phone.locator('table.table').waitFor();
      if (item.path === customerUrl) await phone.locator('.details').waitFor();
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
      await phone.locator('.number-preview').waitFor();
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
    }
    await phone.close();
  }
} finally {
  await browser.close();
  stopChildren();
}

console.log(failures.length === 0 ? '\nAll UI checks passed.' : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
