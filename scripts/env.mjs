// Shared environment for every Billio script.
// Keeps caches, temp files, browsers and the database inside the project folder (D: drive).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const require = createRequire(path.join(root, 'package.json'));

export const dataDir = path.join(root, 'data');
export const dbFile = path.join(dataDir, 'billio.db');

/** See safe-exec.cjs: keeps tools working where Node may not start cmd.exe. Added once. */
function withSafeExec(nodeOptions = '') {
  // Forward slashes: inside NODE_OPTIONS a backslash escapes the next character ("C:\Users\n…").
  const shim = path.join(root, 'scripts', 'safe-exec.cjs').replace(/\\/g, '/');
  return nodeOptions.includes('safe-exec.cjs') ? nodeOptions : `${nodeOptions} --require "${shim}"`.trim();
}

export function billioEnv() {
  const tmp = path.join(root, '.cache', 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  return {
    ...process.env,
    NODE_OPTIONS: withSafeExec(process.env.NODE_OPTIONS),
    TEMP: tmp,
    TMP: tmp,
    npm_config_cache: path.join(root, '.cache', 'npm'),
    PLAYWRIGHT_BROWSERS_PATH: path.join(root, '.cache', 'ms-playwright'),
    CHECKPOINT_DISABLE: '1',
    BILLIO_DATA_DIR: dataDir,
    DATABASE_URL: 'file:' + dbFile.replace(/\\/g, '/'),
  };
}

// Resolve the JS entry file of an installed CLI so it can be started with plain `node`.
const BIN_ENTRIES = {
  prisma: ['prisma', 'build/index.js'],
  tsx: ['tsx', 'dist/cli.mjs'],
  vite: ['vite', 'bin/vite.js'],
  vitest: ['vitest', 'vitest.mjs'],
  tsc: ['typescript', 'bin/tsc'],
  playwright: ['playwright', 'cli.js'],
};

export function binEntry(name) {
  const entry = BIN_ENTRIES[name];
  if (!entry) throw new Error(`Unknown tool: ${name}`);
  const [pkg, file] = entry;
  return path.join(path.dirname(require.resolve(`${pkg}/package.json`)), file);
}
