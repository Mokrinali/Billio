// Prepares folders, the database and the PDF browser. Safe to run repeatedly.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { billioEnv, binEntry, dataDir, dbFile, root } from './env.mjs';
import { prisma } from './prisma.mjs';

/**
 * True when the exact Chromium builds this Playwright version needs finished installing. Checking the
 * revision (not just "a chromium folder") catches a Playwright update and an interrupted download.
 */
function pdfBrowserInstalled(browsers) {
  let needed;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'playwright-core', 'browsers.json'), 'utf8'));
    needed = manifest.browsers.filter((browser) => browser.name === 'chromium' || browser.name === 'chromium-headless-shell');
  } catch {
    return false;
  }
  return needed.every((browser) =>
    fs.existsSync(path.join(browsers, `${browser.name.replaceAll('-', '_')}-${browser.revision}`, 'INSTALLATION_COMPLETE')),
  );
}

/** Chromium for PDFs lives in <project>/.cache/ms-playwright; download it once if missing. */
function ensurePdfBrowser() {
  const browsers = path.join(root, '.cache', 'ms-playwright');
  if (pdfBrowserInstalled(browsers)) return;
  console.log('Downloading Chromium for PDF files (once, about 150 MB)...');
  const result = spawnSync(process.execPath, [binEntry('playwright'), 'install', 'chromium'], {
    cwd: root,
    env: billioEnv(),
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    // Not fatal: everything else works; the PDF button explains what to do.
    console.warn('Chromium could not be downloaded. PDF files will not work until it is installed.');
  }
}

/**
 * After `git pull` a new migration may change the database. Before it runs, keep a plain copy of the
 * database file (data/billio-before-update.db), so an update can never cost data.
 * A migration counts as applied when its name is written in the database file: SQLite stores the
 * _prisma_migrations rows as plain text, so this needs no database library here.
 */
function copyBeforeUpdate() {
  if (!fs.existsSync(dbFile)) return;
  const migrationsDir = path.join(root, 'server', 'prisma', 'migrations');
  const names = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const database = fs.readFileSync(dbFile);
  if (names.every((name) => database.includes(name))) return;
  const copy = path.join(dataDir, 'billio-before-update.db');
  fs.copyFileSync(dbFile, copy);
  console.log(`Database copied before the update: ${copy}`);
}

export function setup() {
  for (const dir of [dataDir, path.join(dataDir, 'uploads'), path.join(root, 'backups')]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Always regenerate: after `git pull` the schema may have changed. It takes well under a second.
  if (prisma(['generate']) !== 0) {
    // On the first start Prisma downloads its database engine (from binaries.prisma.sh).
    console.error(
      [
        '',
        'ბაზის ძრავა ვერ მომზადდა. ყველაზე ხშირად მიზეზი ინტერნეტია: პირველ გაშვებაზე ის ერთხელ ჩამოიტვირთება.',
        'შეამოწმე ინტერნეტი და თავიდან გაუშვი Billio. თუ ორგანიზაციის ქსელში ხარ, IT-ს სთხოვე binaries.prisma.sh-ის დაშვება.',
        '',
      ].join('\n'),
    );
    throw new Error('prisma generate failed');
  }
  copyBeforeUpdate();
  if (prisma(['migrate', 'deploy']) !== 0) {
    // Most likely the database file is damaged. Say what to do instead of a bare stack trace;
    // the file is not moved automatically, it may still be worth saving.
    console.error(
      [
        '',
        'ბაზა (data/billio.db) ვერ გაიხსნა. თუ ის დაზიანებულია:',
        '  1. გადაარქვი მას სახელი, მაგ. billio-damaged.db (წაშლა საჭირო არ არის).',
        '  2. თავიდან გაუშვი Billio (Billio.cmd): შეიქმნება ახალი, ცარიელი ბაზა.',
        '  3. პარამეტრები → სარეზერვო ასლი → აღადგინე ბოლო ასლიდან.',
        '',
      ].join('\n'),
    );
    throw new Error('prisma migrate deploy failed');
  }
  ensurePdfBrowser();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  setup();
}
