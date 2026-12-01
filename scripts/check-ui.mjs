// Browser check of the running app (npm run dev must be running): npm run check:ui
// Verifies that every menu page opens, the menu navigates, and nothing is cut off at phone width.
import fs from 'node:fs';
import path from 'node:path';
import { billioEnv, root } from './env.mjs';

Object.assign(process.env, billioEnv());
const { chromium } = await import('playwright');

const BASE = process.env.BILLIO_URL ?? 'http://127.0.0.1:5173';
const shots = path.join(root, '.cache', 'screenshots');
fs.mkdirSync(shots, { recursive: true });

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
      if (el.closest('.table-scroll') || el.closest('.sidebar')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && (rect.right > window.innerWidth + 0.5 || rect.left < -0.5)) {
        wide.push(`${el.tagName.toLowerCase()}.${el.className}`);
      }
    }
    return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth, wide: wide.slice(0, 5) };
  });
}

const browser = await chromium.launch();
try {
  // Desktop
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  desktop.on('pageerror', (error) => errors.push(String(error)));
  desktop.on('console', (message) => message.type() === 'error' && errors.push(message.text()));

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
    [...document.querySelectorAll('.button, .control')]
      .filter((el) => el.checkVisibility())
      .map((el) => el.getBoundingClientRect().height),
  );
  check(heights.every((h) => h === 44), `buttons and fields are 44px high (${[...new Set(heights)].join(', ')})`);
  await desktop.screenshot({ path: path.join(shots, 'desktop-components.png'), fullPage: true });

  await desktop.getByRole('button', { name: 'წაშლა' }).click();
  check(await desktop.locator('dialog[open]').isVisible(), 'confirm dialog opens');
  await desktop.screenshot({ path: path.join(shots, 'desktop-dialog.png') });
  await desktop.getByRole('button', { name: 'გაუქმება' }).last().click();
  check((await desktop.locator('dialog[open]').count()) === 0, 'confirm dialog closes');

  await desktop.goto(BASE + '/invoices');
  await desktop.screenshot({ path: path.join(shots, 'desktop-invoices.png') });
  check(errors.length === 0, `desktop: no console errors ${errors.join(' | ')}`);

  // Phone widths
  for (const width of [320, 375]) {
    const phone = await browser.newPage({ viewport: { width, height: 720 } });
    for (const item of [...PAGES, { label: 'components', path: '/dev/components' }]) {
      await phone.goto(BASE + item.path);
      await phone.waitForSelector('h1');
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
    await phone.getByRole('link', { name: 'მყიდველები', exact: true }).click();
    await phone.waitForURL('**/customers');
    await phone.waitForTimeout(350);
    check(!(await phone.locator('.sidebar').isVisible()), `phone ${width}px: menu navigates and closes`);

    if (width === 375) {
      await phone.screenshot({ path: path.join(shots, 'phone-customers.png') });
      await menuButton.click();
      await phone.waitForTimeout(350);
      await phone.screenshot({ path: path.join(shots, 'phone-menu-open.png') });
      await phone.goto(BASE + '/dev/components');
      await phone.waitForSelector('.table');
      await phone.screenshot({ path: path.join(shots, 'phone-components.png'), fullPage: true });
    }
    await phone.close();
  }
} finally {
  await browser.close();
}

console.log(failures.length === 0 ? '\nAll UI checks passed.' : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
