// Creates a fresh test database before the test run by applying all migrations.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { binEntry, root } from '../../../scripts/env.mjs';

export default function setup() {
  const testDir = path.join(root, '.cache', 'test');
  fs.rmSync(testDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(testDir, 'data'), { recursive: true });

  const result = spawnSync(process.execPath, [binEntry('prisma'), 'migrate', 'deploy'], {
    cwd: path.join(root, 'server'),
    env: {
      ...process.env,
      DATABASE_URL: 'file:' + path.join(testDir, 'test.db').replace(/\\/g, '/'),
      CHECKPOINT_DISABLE: '1',
    },
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`Test database migration failed:\n${result.stdout}\n${result.stderr}`);
  }
}
