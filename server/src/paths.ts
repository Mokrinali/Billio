import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Data folder: BILLIO_DATA_DIR (set by scripts/env.mjs and by tests), else <project>/data. */
export function dataDir(): string {
  return process.env.BILLIO_DATA_DIR ?? path.join(projectRoot, 'data');
}

export function uploadsDir(): string {
  return path.join(dataDir(), 'uploads');
}
