// Prepares folders, the database and the PDF browser. Safe to run repeatedly.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { billioEnv, binEntry, dataDir, root } from './env.mjs';
import { prisma } from './prisma.mjs';

/** Chromium for PDFs lives in <project>/.cache/ms-playwright; download it once if missing. */
function ensurePdfBrowser() {
  const browsers = path.join(root, '.cache', 'ms-playwright');
  const installed = fs.existsSync(browsers) && fs.readdirSync(browsers).some((name) => name.startsWith('chromium'));
  if (installed) return;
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

export function setup() {
  for (const dir of [dataDir, path.join(dataDir, 'uploads'), path.join(root, 'backups')]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Always regenerate: after `git pull` the schema may have changed. It takes well under a second.
  if (prisma(['generate']) !== 0) {
    throw new Error('prisma generate failed');
  }
  if (prisma(['migrate', 'deploy']) !== 0) {
    throw new Error('prisma migrate deploy failed');
  }
  ensurePdfBrowser();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  setup();
}
