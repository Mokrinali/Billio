// Runs the Prisma CLI against the Billio database: npm run prisma -- <args>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { billioEnv, binEntry, dataDir, root } from './env.mjs';

export function prisma(args) {
  fs.mkdirSync(dataDir, { recursive: true });
  const result = spawnSync(process.execPath, [binEntry('prisma'), ...args], {
    cwd: path.join(root, 'server'),
    env: billioEnv(),
    stdio: 'inherit',
  });
  return result.status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exit(prisma(process.argv.slice(2)));
}
