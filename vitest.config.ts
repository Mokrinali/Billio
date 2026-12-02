import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Server tests run against their own throw-away database and upload folder.
const testDir = path.resolve(import.meta.dirname, '.cache', 'test');

export default defineConfig({
  test: {
    include: ['shared/src/**/*.test.ts', 'server/src/**/*.test.ts'],
    globalSetup: ['server/src/test/globalSetup.ts'],
    env: {
      DATABASE_URL: 'file:' + path.join(testDir, 'test.db').replace(/\\/g, '/'),
      BILLIO_DATA_DIR: path.join(testDir, 'data'),
      BILLIO_BACKUP_DIR: path.join(testDir, 'backups'),
    },
    fileParallelism: false,
  },
});
