// Prepares folders and the database. Safe to run repeatedly.
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, root } from './env.mjs';
import { prisma } from './prisma.mjs';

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
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  setup();
}
