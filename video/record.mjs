// Records the screen part of the presentation video: node video/record.mjs
// Starts its own copy of Billio on an empty database (.cache/video/app, separate ports), plays every
// scene in a real browser and writes one video file plus the time each scene starts in it.
// Actions wait for the subtitle they belong to, so what happens on screen matches what is said.
// Needs the voice-over first (node video/voice.mjs): the scene lengths come from it.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { startFakeSmtp } from '../scripts/fake-smtp.mjs';
import { billioEnv, binEntry } from '../scripts/env.mjs';
import { outDir, root, videoDir } from './lib.mjs';
import { TAIL } from './record-settings.mjs';
import { scenePaths } from './voice.mjs';

const API_PORT = 3103;
const CLIENT_PORT = 5176;
const BASE = `http://127.0.0.1:${CLIENT_PORT}`;
const API = `http://127.0.0.1:${API_PORT}/api`;
const W = 1600;
const H = 900;

const appDir = path.join(outDir, 'app');
const recordingDir = path.join(outDir, 'recording');
const assets = path.join(videoDir, 'assets');
fs.rmSync(appDir, { recursive: true, force: true });
fs.rmSync(recordingDir, { recursive: true, force: true });
fs.mkdirSync(path.join(appDir, 'data'), { recursive: true });
fs.mkdirSync(recordingDir, { recursive: true });

// ---------- The scenes' timing, from the voice-over ----------

const meta = {};
for (let n = 1; n <= 17; n++) {
  const file = scenePaths(n).meta;
  if (!fs.existsSync(file)) throw new Error(`Voice-over for scene ${n} is missing: run node video/voice.mjs`);
  meta[n] = JSON.parse(fs.readFileSync(file, 'utf8'));
}

// ---------- Demo data ----------

const today = new Date();
const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const daysFromToday = (days) => iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days));
const year = today.getFullYear();

/** A valid Georgian IBAN for a bank code and account digits (mod-97 check digits). */
function iban(bank, account) {
  const numeric = `${bank}${account}GE00`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  let rest = 0;
  for (const digit of numeric) rest = (rest * 10 + Number(digit)) % 97;
  return `GE${String(98 - rest).padStart(2, '0')}${bank}${account}`;
}

const COMPANY = {
  name: 'GRAVITA',
  taxId: '405512790',
  address: 'თბილისი, ვაჟა-ფშაველას გამზირი 71',
  phone: '+995 32 2 47 00 00',
  email: 'info@gravita.ge',
  website: 'www.gravita.ge',
};
const BANKS = [
  { bankName: 'სს თიბისი ბანკი', bankCode: 'TBCBGE22', iban: iban('TB', '7712345678900001'), currency: 'GEL' },
  { bankName: 'სს საქართველოს ბანკი', bankCode: 'BAGAGE22', iban: iban('BG', '0000000555123401'), currency: 'USD' },
];
const SEEDED_CUSTOMERS = [
  { name: 'შპს მზიური ჰორიზონტი', taxId: '404872311', address: 'თბილისი, ჭავჭავაძის გამზირი 33', email: 'buh@mziuri-horizonti.ge' },
  { name: 'შპს კავკასიონ ლოჯისტიკი', taxId: '405199827', address: 'რუსთავი, მეგობრობის გამზირი 12', email: 'finance@kavkasioni-logistics.ge' },
  { name: 'ი/მ ნინო კაპანაძე', taxId: '01024057781', address: 'ქუთაისი, რუსთაველის 8', email: 'nino.kapanadze@mail.ge' },
  { name: 'შპს ბათუმი დიზაინ სტუდიო', taxId: '445433210', address: 'ბათუმი, გორგილაძის 45', email: 'office@batumi-design.ge' },
];
const NEW_CUSTOMER = { name: 'შპს ალფა ტრეიდი', badTaxId: '40561', taxId: '405611223', address: 'თბილისი, წერეთლის გამზირი 116', email: 'buh@alfa-treidi.ge' };
const PRODUCTS = [
  ['ვებგვერდის დამზადება', 'სერვისი', 2500, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['ლოგოს დიზაინი', 'სერვისი', 800, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['SEO ოპტიმიზაცია', 'თვე', 600, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['ჰოსტინგი და დომენი', 'წელი', 240, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['სერვერის მომსახურება', 'თვე', 450, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['ლეპტოპი Lenovo ThinkPad', 'ცალი', 3200, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['მონიტორი 27"', 'ცალი', 750, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['ქსელის მონტაჟი', 'სერვისი', 1200, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['მობილური აპლიკაცია', 'სერვისი', 6500, 'USD', 'ფასი მოიცავს დღგ-ს'],
  ['ტექნიკური მხარდაჭერა', 'საათი', 90, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['სოციალური მედიის მართვა', 'თვე', 700, 'GEL', 'ფასი მოიცავს დღგ-ს'],
  ['ფოტოგადაღება', 'საათი', 150, 'GEL', 'ფასი მოიცავს დღგ-ს'],
];

async function productsWorkbook() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('ფასები');
  sheet.addRow(['დასახელება', 'ერთეული', 'ფასი', 'ვალუტა', 'დღგ']);
  for (const row of PRODUCTS) sheet.addRow(row);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// ---------- The app, on its own database and ports ----------

const env = {
  ...billioEnv(),
  DATABASE_URL: 'file:' + path.join(appDir, 'demo.db').replace(/\\/g, '/'),
  BILLIO_DATA_DIR: path.join(appDir, 'data'),
  BILLIO_BACKUP_DIR: path.join(appDir, 'backups'),
  // The old-Billio search must not show the real folders of the computer it is recorded on.
  BILLIO_OLD_SEARCH_ROOTS: path.join(appDir, 'old-search'),
  PORT: String(API_PORT),
  BILLIO_API_PORT: String(API_PORT),
  BILLIO_CLIENT_PORT: String(CLIENT_PORT),
};
// The project's own Chromium (.cache/ms-playwright) for this process too, not only for the app.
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
process.on('exit', () => children.forEach((child) => child.kill()));

async function waitUp(url) {
  for (let i = 0; i < 80; i++) {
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

const smtp = await startFakeSmtp({ user: 'info@gravita.ge', password: 'demo-password' });

// ---------- Browser and the visible mouse ----------

// Loaded only now: Playwright reads PLAYWRIGHT_BROWSERS_PATH when it is imported.
const { chromium } = await import('playwright');
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: W, height: H },
  recordVideo: { dir: recordingDir, size: { width: W, height: H } },
  acceptDownloads: true,
  locale: 'ka-GE',
});
// The recording shows no mouse: draw one, with a ring on every click.
await context.addInitScript(() => {
  const install = () => {
    if (document.getElementById('demo-cursor')) return;
    const style = document.createElement('style');
    style.textContent =
      '#demo-cursor{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;will-change:transform}' +
      '.demo-ring{position:fixed;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;border:3px solid #0F6B5C;z-index:2147483646;pointer-events:none;animation:demo-ring .55s ease-out forwards}' +
      '@keyframes demo-ring{from{transform:scale(.3);opacity:1}to{transform:scale(1.3);opacity:0}}';
    document.documentElement.appendChild(style);
    const cursor = document.createElement('div');
    cursor.id = 'demo-cursor';
    cursor.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 2.5l14 10.2-6.4 1.2-3.7 6.6z" fill="#17201E" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const last = window.__demoMouse ?? { x: -100, y: -100 };
    cursor.style.transform = `translate(${last.x - 4}px, ${last.y - 2}px)`;
    document.documentElement.appendChild(cursor);
    document.addEventListener(
      'mousemove',
      (event) => {
        window.__demoMouse = { x: event.clientX, y: event.clientY };
        cursor.style.transform = `translate(${event.clientX - 4}px, ${event.clientY - 2}px)`;
      },
      true,
    );
    document.addEventListener(
      'mousedown',
      (event) => {
        const ring = document.createElement('div');
        ring.className = 'demo-ring';
        ring.style.left = `${event.clientX}px`;
        ring.style.top = `${event.clientY}px`;
        document.documentElement.appendChild(ring);
        setTimeout(() => ring.remove(), 700);
      },
      true,
    );
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
});

const page = await context.newPage();
const videoStart = Date.now();
page.on('dialog', (dialog) => void dialog.accept());
let mouse = { x: W / 2, y: H / 2 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A step that only adds to the picture: if it fails, say so and go on. */
async function soft(step) {
  try {
    await step();
  } catch (error) {
    console.warn(`  scene ${current}: skipped a step (${String(error.message).split('\n')[0]})`);
  }
}
const now = () => (Date.now() - videoStart) / 1000;

// ---------- Scene timing ----------

const marks = {};
let current = 0;
async function begin(n) {
  current = n;
  marks[n] = now();
  console.log(`scene ${n} at ${marks[n].toFixed(1)} s`);
}
/** Waits until subtitle `index` of the current scene starts (plus `delay` seconds). */
async function at(index, delay = 0) {
  const cue = meta[current].cues[index];
  const target = marks[current] + (cue ? cue.start : meta[current].duration) + delay;
  const wait = target - now();
  if (wait > 0) await sleep(wait * 1000);
}
async function end() {
  const target = marks[current] + meta[current].duration + TAIL;
  const over = now() - target;
  if (over > 0) console.warn(`  scene ${current} ran ${over.toFixed(1)} s past its narration`);
  else await sleep(-over * 1000);
}

// ---------- Moving, clicking, typing like a person ----------

async function reveal(locator, timeout = 15000) {
  await locator.waitFor({ state: 'visible', timeout });
  const box = await locator.boundingBox();
  if (!box || box.y < 80 || box.y + box.height > H - 60) {
    await locator.evaluate((element) => element.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await sleep(700);
  }
}
/** Points at something to draw the eye. Not essential: a miss is reported, not fatal. */
async function hover(locator) {
  // Short wait: a missing element must not stall the scene.
  await soft(() => point(locator, 4000));
}
async function point(locator, timeout = 15000) {
  await reveal(locator, timeout);
  const box = await locator.boundingBox();
  const x = box.x + Math.min(box.width / 2, 60);
  const y = box.y + box.height / 2;
  const distance = Math.hypot(x - mouse.x, y - mouse.y);
  await page.mouse.move(x, y, { steps: Math.max(10, Math.round(distance / 18)) });
  mouse = { x, y };
  await sleep(180);
}
async function click(locator) {
  await point(locator);
  await locator.click();
  await sleep(350);
}
async function type(locator, text, delay = 45) {
  await click(locator);
  await locator.fill('');
  await locator.pressSequentially(text, { delay });
}
/** Types into an auto-saving field and waits for its "saved" confirmation. */
async function typeAndSave(scope, label, text, delay = 45) {
  const field = scope.getByLabel(label, { exact: true });
  await type(field, text, delay);
  await field.press('Tab');
  await scope.locator('.field', { has: field }).getByText('შენახულია ✓').waitFor({ timeout: 3000 }).catch(() => {});
  await sleep(250);
}
async function select(locator, value) {
  await click(locator);
  await locator.selectOption(value);
  await sleep(500);
}
async function scrollBy(pixels) {
  await page.mouse.wheel(0, pixels);
  await sleep(600);
}
async function go(url) {
  await page.goto(BASE + url);
  await page.locator('.page-header, h1').first().waitFor({ timeout: 15000 });
  await page.mouse.move(mouse.x, mouse.y);
  await sleep(400);
}
async function upload(card, title, file) {
  // The file input is hidden; point at the visible upload button next to it.
  const uploadBlock = card.locator('.image-upload', { hasText: title }).first();
  await hover(uploadBlock.getByRole('button', { name: /ატვირთვა|შეცვლა/ }).first());
  await uploadBlock.locator('input[type=file]').setInputFiles(path.join(assets, file));
  await uploadBlock.locator('img').first().waitFor({ timeout: 10000 });
  await sleep(500);
}

// ---------- Title slides (an overlay over the app, in its fonts) ----------

const markSvg = fs.readFileSync(path.join(root, 'logo', 'billio-mark.svg'), 'utf8').replace(/width="512" height="512"/, 'width="120" height="120"');
async function slide(html) {
  await page.evaluate(
    ({ html }) => {
      document.getElementById('demo-slide')?.remove();
      const overlay = document.createElement('div');
      overlay.id = 'demo-slide';
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483600;background:#F4F7F6;display:flex;align-items:center;justify-content:center;flex-direction:column;font-family:var(--font-sans, "Noto Sans Georgian", "Noto Sans", sans-serif);color:#17201E;transition:opacity .5s';
      overlay.innerHTML = html;
      document.body.appendChild(overlay);
    },
    { html },
  );
  await sleep(300);
}
async function hideSlide() {
  await page.evaluate(() => {
    const overlay = document.getElementById('demo-slide');
    if (!overlay) return;
    overlay.style.opacity = '0';
    setTimeout(() => overlay.remove(), 550);
  });
  await sleep(600);
}
const brand = (subtitle) => `
  <div style="display:flex;align-items:center;gap:22px">${markSvg}
    <span style="font-family:var(--font-logo, 'Space Grotesk', sans-serif);font-weight:700;font-size:96px;letter-spacing:-2px;color:#0B5247">Billio</span></div>
  <p style="margin-top:28px;font-size:30px;color:#56635F">${subtitle}</p>`;

// =====================================================================
// Scenes 3–16 in order, then 17, 1 and 2 (they need the finished data).
// =====================================================================

await page.goto(BASE + '/settings');
await page.getByText('კომპანია ჯერ არ არის').waitFor();
await sleep(800);

// ---------- 3. Company and requisites ----------
await begin(3);
await at(0, 0.8);
await click(page.getByRole('button', { name: '+ ახალი კომპანია' }));
const newCompany = page.locator('dialog[open]');
await type(newCompany.getByLabel('კომპანიის სახელი'), COMPANY.name, 110);
await sleep(300);
await click(newCompany.getByRole('button', { name: 'შექმნა' }));
await page.getByLabel('საიდენტიფიკაციო კოდი', { exact: true }).waitFor();
await at(2);
await typeAndSave(page, 'საიდენტიფიკაციო კოდი', COMPANY.taxId);
await typeAndSave(page, 'მისამართი', COMPANY.address);
await typeAndSave(page, 'ტელეფონი', COMPANY.phone);
await typeAndSave(page, 'ელფოსტა', COMPANY.email);
await typeAndSave(page, 'ვებგვერდი', COMPANY.website);
await at(6);
await hover(page.locator('.field', { has: page.getByLabel('საიდენტიფიკაციო კოდი', { exact: true }) }).first());
await end();

// ---------- 4. Logo, bank account, signature and stamp ----------
await begin(4);
const logoCard = page.locator('.card', { hasText: 'ლოგო ინვოისზე' });
await at(0, 0.3);
await upload(logoCard, 'ლოგო ინვოისზე', 'gravita-logo.png');
await at(2);
await click(page.getByRole('button', { name: '+ ანგარიშის დამატება' }));
let bankForm = page.getByRole('form', { name: 'ახალი ანგარიში' });
await type(bankForm.getByLabel('ბანკი', { exact: true }), BANKS[0].bankName, 40);
await type(bankForm.getByLabel('ბანკის კოდი', { exact: true }), BANKS[0].bankCode, 50);
await type(bankForm.getByLabel('IBAN', { exact: true }), BANKS[0].iban, 35);
await click(bankForm.getByRole('button', { name: 'შენახვა' }));
await page.locator('.sub-card', { hasText: 'ძირითადი' }).waitFor();
await at(4);
// The second account is added quickly; the narration only mentions it.
await api('POST', `/companies/${(await api('GET', '/settings')).activeCompanyId}/bank-accounts`, BANKS[1]);
await page.reload();
await page.locator('.sub-card', { hasText: BANKS[1].bankName }).waitFor().catch(() => {});
await hover(page.locator('.sub-card', { hasText: BANKS[1].bankName }).first());
await at(6);
const signatureCard = page.locator('.card', { hasText: 'ხელმოწერა და ბეჭედი' });
await upload(signatureCard, 'ხელმოწერა', 'signature.svg');
await upload(signatureCard, 'ბეჭედი', 'stamp.svg');
// Without this the document keeps an empty line and "ბ.ა." instead of the signature and stamp.
await click(signatureCard.getByLabel('ავტომატურად ჩაისვას ინვოისში'));
await end();

// ---------- 5. Numbering, template, colour, QR ----------
await begin(5);
const numbering = page.locator('.card', { hasText: 'ინვოისის ნუმერაცია' });
await at(0, 0.3);
await reveal(numbering);
await typeAndSave(numbering, 'პრეფიქსი', 'INV-{YYYY}-');
await hover(numbering.locator('.number-preview__value'));
await at(1);
await click(numbering.getByLabel('ნუმერაცია ყოველი წლის დასაწყისში განულდეს'));
await at(3);
await click(page.getByText('ფერადი სათაურით'));
await sleep(600);
await hover(page.locator('#accent-color'));
await page.locator('#accent-color').fill('#1d3e7a');
await sleep(900);
await at(4);
await click(page.getByLabel('QR კოდი ინვოისზე'));
await end();

// ---------- Between scenes: last year's work, so lists and reports have something to show ----------
const companyId = (await api('GET', '/settings')).activeCompanyId;
const accounts = await api('GET', `/companies/${companyId}/bank-accounts`);
const gelAccount = accounts.find((account) => account.currency === 'GEL').id;
const usdAccount = accounts.find((account) => account.currency === 'USD').id;
const customers = [];
for (const customer of SEEDED_CUSTOMERS) customers.push(await api('POST', `/companies/${companyId}/customers`, customer));
const line = (name, unit, quantity, price) => ({
  productId: null,
  name,
  unit,
  quantity: quantity * 1000,
  unitPrice: Math.round(price * 100),
  discountType: null,
  discountValue: 0,
});
const HISTORY = [
  // [customer, month (1-12), day, due in days, paid share, currency, items]
  [0, 1, 15, 10, 1, 'GEL', [line('ვებგვერდის დამზადება', 'სერვისი', 1, 2500)]],
  [1, 2, 3, 15, 1, 'GEL', [line('სერვერის მომსახურება', 'თვე', 3, 450)]],
  [2, 2, 20, 10, 1, 'GEL', [line('ლოგოს დიზაინი', 'სერვისი', 1, 800), line('ფოტოგადაღება', 'საათი', 4, 150)]],
  [3, 3, 11, 10, 1, 'GEL', [line('სოციალური მედიის მართვა', 'თვე', 2, 700)]],
  [0, 4, 7, 15, 1, 'GEL', [line('SEO ოპტიმიზაცია', 'თვე', 3, 600)]],
  [1, 5, 19, 10, 1, 'USD', [line('მობილური აპლიკაცია', 'სერვისი', 1, 6500)]],
  [2, 6, 2, 10, 1, 'GEL', [line('ლეპტოპი Lenovo ThinkPad', 'ცალი', 2, 3200)]],
  [0, 7, 14, 10, 1, 'GEL', [line('ტექნიკური მხარდაჭერა', 'საათი', 20, 90)]],
  [3, 8, 5, 10, 1, 'GEL', [line('ქსელის მონტაჟი', 'სერვისი', 1, 1200), line('მონიტორი 27"', 'ცალი', 4, 750)]],
  [1, 9, 22, 15, 1, 'GEL', [line('სერვერის მომსახურება', 'თვე', 3, 450)]],
  [0, 10, 9, 10, 1, 'GEL', [line('ჰოსტინგი და დომენი', 'წელი', 1, 240), line('SEO ოპტიმიზაცია', 'თვე', 2, 600)]],
  [2, 10, 28, 10, 0.5, 'GEL', [line('ლეპტოპი Lenovo ThinkPad', 'ცალი', 1, 3200)]],
  [3, 11, 4, 14, 0, 'GEL', [line('სოციალური მედიის მართვა', 'თვე', 3, 700)]],
  [1, 11, 18, 10, 0, 'GEL', [line('ტექნიკური მხარდაჭერა', 'საათი', 12, 90)]],
];
for (const [customer, month, day, dueIn, paidShare, currency, items] of HISTORY) {
  const date = iso(new Date(year, month - 1, day));
  const due = iso(new Date(year, month - 1, day + dueIn));
  const invoice = await api('POST', `/companies/${companyId}/invoices`, {
    status: 'SENT',
    number: null,
    date,
    dueDate: due,
    customerId: customers[customer].id,
    bankAccountId: currency === 'USD' ? usdAccount : gelAccount,
    currency,
    vatMode: 'INCLUDED',
    language: currency === 'USD' ? 'BILINGUAL' : 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: 'გადახდა ინვოისის მიღებიდან 10 დღეში.',
    deliveryTerms: '',
    note: '',
    items,
  });
  if (paidShare > 0) {
    await api('POST', `/invoices/${invoice.id}/payments`, { date: due, amount: Math.round(invoice.total * paidShare) });
  }
}
// This month: one due in two days (a reminder) and one already late.
for (const [customer, dateIn, dueIn, items] of [
  [0, -12, 2, [line('SEO ოპტიმიზაცია', 'თვე', 1, 600)]],
  [3, -20, -5, [line('ფოტოგადაღება', 'საათი', 6, 150)]],
]) {
  await api('POST', `/companies/${companyId}/invoices`, {
    status: 'SENT',
    number: null,
    date: daysFromToday(dateIn),
    dueDate: daysFromToday(dueIn),
    customerId: customers[customer].id,
    bankAccountId: gelAccount,
    currency: 'GEL',
    vatMode: 'INCLUDED',
    language: 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: '',
    deliveryTerms: '',
    note: '',
    items,
  });
}

// ---------- 6. Customers ----------
await go('/customers');
await begin(6);
await at(0, 0.3);
await click(page.getByRole('button', { name: '+ მყიდველის დამატება' }).first());
const customerDialog = page.locator('dialog[open]');
await type(customerDialog.getByLabel('სახელი', { exact: true }), NEW_CUSTOMER.name, 60);
await type(customerDialog.getByLabel('საიდენტიფიკაციო კოდი'), NEW_CUSTOMER.badTaxId, 90);
await customerDialog.getByLabel('მისამართი').click();
await at(2);
await customerDialog.getByText(/კოდი უნდა იყოს/).waitFor({ timeout: 5000 }).catch(() => {});
await sleep(1200);
await type(customerDialog.getByLabel('საიდენტიფიკაციო კოდი'), NEW_CUSTOMER.taxId, 70);
await type(customerDialog.getByLabel('მისამართი'), NEW_CUSTOMER.address, 35);
await type(customerDialog.getByLabel('ელფოსტა'), NEW_CUSTOMER.email, 40);
await click(customerDialog.getByRole('button', { name: 'შენახვა' }));
await customerDialog.waitFor({ state: 'hidden' }).catch(() => {});
await at(4);
await click(page.getByRole('link', { name: SEEDED_CUSTOMERS[0].name }));
await page.locator('table').first().waitFor().catch(() => {});
await sleep(800);
await scrollBy(300);
await at(5);
await hover(page.getByRole('button', { name: 'დაარქივება' }));
await end();

// ---------- 7. Products and the Excel import ----------
await go('/products');
await begin(7);
await at(0, 0.3);
await click(page.getByRole('button', { name: '+ პროდუქტის დამატება' }).first());
const productDialog = page.locator('dialog[open]');
await type(productDialog.getByLabel('დასახელება', { exact: true }), 'IT კონსულტაცია', 55);
const unitField = productDialog.getByLabel('ერთეული', { exact: true });
if ((await unitField.evaluate((element) => element.tagName)) === 'SELECT') await select(unitField, 'საათი');
else await type(unitField, 'საათი');
await type(productDialog.getByLabel('ფასი', { exact: true }), '120', 120);
await click(productDialog.getByRole('button', { name: 'შენახვა' }));
await productDialog.waitFor({ state: 'hidden' }).catch(() => {});
await at(2);
await click(page.getByRole('button', { name: 'იმპორტი', exact: true }));
const importDialog = page.locator('dialog[open]');
await importDialog.locator('input[type=file]').setInputFiles({
  name: 'GRAVITA-ფასები.xlsx',
  mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  buffer: await productsWorkbook(),
});
await importDialog.getByText(/ახალი: \d+/).waitFor({ timeout: 15000 });
await at(3);
await soft(() => hover(importDialog.getByText(/ახალი: \d+/)));
await sleep(1500);
await click(importDialog.getByRole('button', { name: /^იმპორტი \(\d+\)$/ }));
await importDialog.getByText('იმპორტი დასრულდა').waitFor();
await sleep(800);
await click(importDialog.getByRole('button', { name: 'დახურვა' }));
await at(5);
// The sample file link shows before a file is chosen: open the dialog again to point at it.
await click(page.getByRole('button', { name: 'იმპორტი', exact: true }));
await soft(() => hover(page.locator('dialog[open]').getByRole('link', { name: 'ნიმუშის ჩამოტვირთვა' })));
await sleep(1200);
await soft(() => click(page.locator('dialog[open]').getByRole('button', { name: 'გაუქმება' })));
await end();

// ---------- 8. A new invoice ----------
await go('/invoices/new');
await begin(8);
await at(1);
await hover(page.getByLabel('ინვოისის ნომერი'));
await hover(page.getByLabel(/^თარიღი/));
await at(3);
await hover(page.locator('.preview__parties'));
await at(4);
const customerBox = page.getByRole('combobox', { name: 'მყიდველი', exact: true });
await type(customerBox, 'ალფა', 120);
await click(page.getByRole('option', { name: new RegExp(NEW_CUSTOMER.name) }));
await at(6);
await type(page.getByLabel('1. დასახელება').first(), 'ვებგვერდ', 110);
await click(page.getByRole('option', { name: /ვებგვერდის დამზადება/ }));
await click(page.getByRole('button', { name: '+ პოზიციის დამატება' }));
await type(page.getByLabel('2. დასახელება').first(), 'IT კონს', 110);
await click(page.getByRole('option', { name: /IT კონსულტაცია/ }));
await at(9);
await type(page.getByLabel('2. რაოდენობა'), '10', 250);
await sleep(600);
await at(11);
await hover(page.locator('.preview'));
await end();

// ---------- 9. VAT, discounts, terms, currency, language ----------
await begin(9);
await at(0, 0.3);
const vat = page.getByLabel('დღგ', { exact: true });
await select(vat, 'ADDED');
await sleep(1200);
await select(vat, 'INCLUDED');
await at(3);
await type(page.getByLabel('2. ფასდაკლება', { exact: true }), '10', 200);
await type(page.getByLabel('ფასდაკლება ჯამზე'), '5', 200);
await at(4);
const terms = page.getByLabel('გადახდის პირობა', { exact: true });
const termOption = await terms.locator('option').nth(2).getAttribute('value');
await select(terms, termOption);
await at(5);
const currency = page.getByLabel('ვალუტა', { exact: true });
await select(currency, 'USD');
await sleep(900);
await select(currency, 'GEL');
await select(page.getByLabel('ინვოისის ენა'), 'BILINGUAL');
await type(page.getByLabel(/^გადახდის ვადა/), daysFromToday(10).split('-').reverse().join('.'), 70);
await at(8);
await hover(page.locator('[data-words="ka"]'));
await end();

// ---------- 10. Save, PDF, print, QR ----------
await begin(10);
await at(0, 0.2);
await click(page.getByRole('button', { name: 'შენახვა', exact: true }));
await page.getByText(/ინვოისი შენახულია: №/).waitFor();
const invoiceId = Number(page.url().match(/\/invoices\/(\d+)/)[1]);
await at(2);
const download = page.waitForEvent('download').catch(() => null);
await click(page.getByRole('button', { name: 'PDF', exact: true }));
await download;
await page.getByText(/PDF ჩამოიტვირთა/).waitFor({ timeout: 30000 }).catch(() => {});
await sleep(600);
await page.goto(`${BASE}/api/invoices/${invoiceId}/document`);
await page.mouse.move(mouse.x, mouse.y);
await sleep(1500);
await scrollBy(450);
await scrollBy(450);
await at(5);
await page.goBack();
await page.getByRole('button', { name: 'ბეჭდვა' }).waitFor();
await sleep(400);
await hover(page.getByRole('button', { name: 'ბეჭდვა' }));
await at(6);
await hover(page.getByRole('button', { name: 'PDF', exact: true }));
await end();

// ---------- 11. Email ----------
await go('/settings');
await begin(11);
const mailCard = page.locator('.card', { hasText: 'მეილის გაგზავნა' });
await reveal(mailCard.getByLabel('SMTP სერვერი'));
await typeAndSave(mailCard, 'SMTP სერვერი', 'smtp.gmail.com', 22);
await typeAndSave(mailCard, 'პორტი', '587', 60);
await typeAndSave(mailCard, 'მომხმარებელი', 'info@gravita.ge', 22);
await typeAndSave(mailCard, 'პაროლი', 'demo-password', 22);
await hover(mailCard.getByRole('button', { name: 'სატესტო მეილის გაგზავნა' }));
// Behind the scenes the demo sends to a local test server instead of Gmail.
await api('PATCH', `/companies/${companyId}`, { smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpUser: 'info@gravita.ge', smtpPassword: 'demo-password' });
await at(3);
await go(`/invoices/${invoiceId}/edit`);
await click(page.getByRole('button', { name: 'მეილით გაგზავნა' }));
const sendDialog = page.locator('dialog[open]');
await sendDialog.getByLabel('სათაური').waitFor();
await hover(sendDialog.getByLabel('მიმღები'));
await hover(sendDialog.getByLabel('სათაური'));
await at(6);
await click(sendDialog.getByRole('button', { name: 'გაგზავნა' }));
await page.getByText(/ინვოისი გაიგზავნა/).waitFor({ timeout: 20000 }).catch(() => {});
await sleep(600);
await reveal(page.getByText('მეილით გაიგზავნა').first());
await end();

// ---------- 12. Archive, statuses, payments ----------
await go('/invoices');
await begin(12);
await at(0, 0.3);
await soft(() => hover(page.locator('.summary-card').first()));
await at(2);
await type(page.getByPlaceholder(/ძებნა/), 'მზიური', 110);
await sleep(1200);
await page.getByPlaceholder(/ძებნა/).fill('');
await click(page.getByRole('button', { name: 'ვადაგადაცილებული', exact: true }));
await sleep(1200);
await click(page.getByRole('button', { name: 'ყველა', exact: true }));
await at(4);
const partlyPaid = await api('GET', `/companies/${companyId}/invoices?status=SENT`);
const target = partlyPaid.find((item) => item.paid > 0) ?? partlyPaid[0];
await click(page.getByRole('button', { name: `${target.number}: მოქმედებები` }));
await click(page.getByRole('menuitem', { name: 'გადახდის ჩანიშვნა' }));
const payDialog = page.locator('dialog[open]');
await payDialog.getByLabel('თანხა', { exact: true }).waitFor();
await sleep(500);
await click(payDialog.getByRole('button', { name: 'გადახდის ჩანიშვნა' }));
await payDialog.getByText('ინვოისი სრულად არის გადახდილი.').waitFor({ timeout: 10000 }).catch(() => {});
await sleep(1200);
await click(payDialog.getByRole('button', { name: 'დახურვა' }));
await end();

// ---------- 13. Reminders and duplicating ----------
await begin(13);
await at(0, 0.2);
const reminders = page.locator('section.reminders');
await reveal(reminders);
await hover(reminders.locator('.reminder-list').first());
await sleep(800);
await click(reminders.getByRole('button', { name: 'შეხსენების გაგზავნა' }).first());
const reminderDialog = page.locator('dialog[open]');
await reminderDialog.getByLabel('სათაური').waitFor();
await sleep(900);
await click(reminderDialog.getByRole('button', { name: 'გაგზავნა' }));
await page.getByText(/შეხსენება გაიგზავნა/).first().waitFor({ timeout: 20000 }).catch(() => {});
await at(5);
const someInvoice = (await api('GET', `/companies/${companyId}/invoices`)).find((item) => item.displayStatus === 'PAID');
await click(page.getByRole('button', { name: `${someInvoice.number}: მოქმედებები` }));
await click(page.getByRole('menuitem', { name: 'დუბლირება' }));
await page.getByText(/ასლი ინვოისიდან/).waitFor({ timeout: 10000 }).catch(() => {});
await sleep(600);
await hover(page.getByLabel(/^თარიღი/));
await end();

// ---------- 14. Quote → invoice → act ----------
await go('/quotes/new');
await begin(14);
await at(0, 0.3);
await type(page.getByRole('combobox', { name: 'მყიდველი', exact: true }), 'კავკასიონ', 90);
await click(page.getByRole('option', { name: /კავკასიონ/ }));
await type(page.getByLabel('1. დასახელება').first(), 'ქსელის', 110);
await click(page.getByRole('option', { name: /ქსელის მონტაჟი/ }));
await type(page.getByLabel(/^ძალაშია -მდე/), daysFromToday(14).split('-').reverse().join('.'), 70);
await click(page.getByRole('button', { name: 'შენახვა', exact: true }));
await page.getByText(/წინადადება შენახულია/).waitFor();
await at(2);
await click(page.getByRole('button', { name: 'ინვოისად გადაქცევა' }));
await page.getByText(/ინვოისი შეიქმნა წინადადებიდან/).waitFor({ timeout: 15000 });
await sleep(1200);
await at(4);
await click(page.getByRole('button', { name: 'მიღება-ჩაბარების აქტის შექმნა' }));
await page.getByText(/აქტი შეიქმნა/).waitFor({ timeout: 15000 });
await sleep(1200);
await at(6);
await scrollBy(300);
await end();

// ---------- 15. Reports ----------
await go('/reports');
await begin(15);
await at(0, 0.3);
await click(page.getByRole('button', { name: 'ეს წელი' }));
await hover(page.locator('.sales-chart').first());
await at(1);
await scrollBy(500);
await at(3);
await hover(page.getByRole('link', { name: 'Excel', exact: true }));
await hover(page.getByRole('link', { name: 'PDF', exact: true }));
await end();

// ---------- 16. Backups ----------
await go('/settings');
await begin(16);
const backupCard = page.locator('.card', { has: page.locator('.card__title', { hasText: /^სარეზერვო ასლი$/ }) }).last();
await reveal(backupCard.locator('table').first());
await hover(backupCard.getByRole('cell', { name: 'ავტომატური' }).first());
await at(1);
await click(backupCard.getByRole('button', { name: 'ასლის შექმნა' }));
await backupCard.getByText(/ასლი შეიქმნა/).waitFor({ timeout: 15000 }).catch(() => {});
await hover(backupCard.getByLabel('ასლების საქაღალდე'));
await at(4);
await click(backupCard.locator('tbody tr').first().getByRole('button', { name: 'აღდგენა', exact: true }));
await page.locator('dialog[open]').getByText('ყველა მიმდინარე მონაცემი შეიცვლება').waitFor();
await sleep(1800);
await click(page.locator('dialog[open]').getByRole('button', { name: 'გაუქმება' }));
await end();

// ---------- 17. Closing ----------
await go('/invoices');
await begin(17);
await at(0, 0.3);
await scrollBy(400);
await at(2);
await slide(brand('ინვოისები მარტივად'));
await end();

// ---------- 1. Introduction ----------
await hideSlide();
await go('/invoices');
await slide(brand('ინვოისების პროგრამა'));
await sleep(500);
await begin(1);
await at(1, 0.6);
await hideSlide();
await at(3);
await go(`/invoices/${invoiceId}/edit`);
await at(5);
await go('/reports');
await end();

// ---------- 2. Download and start ----------
const step = (n, title, detail, done) => `
  <div style="display:flex;gap:24px;align-items:flex-start;padding:22px 30px;border-radius:16px;background:${done ? '#fff' : 'transparent'};box-shadow:${done ? '0 6px 20px rgba(23,32,30,.08)' : 'none'};opacity:${done ? 1 : 0.35};transition:all .4s;width:900px">
    <span style="flex:none;width:56px;height:56px;border-radius:50%;background:#0F6B5C;color:#fff;font-size:28px;font-weight:700;display:flex;align-items:center;justify-content:center">${n}</span>
    <div><div style="font-size:30px;font-weight:600">${title}</div><div style="font-size:22px;color:#56635F;margin-top:6px">${detail}</div></div>
  </div>`;
const steps = (shown) => `
  <h2 style="font-size:40px;margin-bottom:34px">ჩამოტვირთვა და გაშვება</h2>
  <div style="display:flex;flex-direction:column;gap:16px">
    ${step(1, 'დააყენეთ Node.js', 'nodejs.org — უფასოა, ერთხელ დგება', shown >= 1)}
    ${step(2, 'ჩამოტვირთეთ Billio zip ფაილად', 'გახსენით ნებისმიერ საქაღალდეში', shown >= 2)}
    ${step(3, 'ორჯერ დააჭირეთ Billio.cmd-ს', 'პირველ ჯერზე რამდენიმე წუთი, შემდეგ რამდენიმე წამი', shown >= 3)}
    ${step(4, 'Billio ბრაუზერში თავისით გაიხსნება', 'http://127.0.0.1:5173', shown >= 4)}
  </div>`;
await slide(steps(0));
await begin(2);
await slide(steps(1));
await at(2);
await slide(steps(2));
await at(3);
await slide(steps(3));
await at(4);
await slide(steps(4));
await end();

// ---------- Done ----------
const video = page.video();
await context.close();
await browser.close();
await smtp.close();
const recorded = await video.path();
fs.renameSync(recorded, path.join(recordingDir, 'take.webm'));
fs.writeFileSync(path.join(recordingDir, 'marks.json'), JSON.stringify(marks, null, 2));
console.log('recorded', path.join(recordingDir, 'take.webm'));
process.exit(0);
