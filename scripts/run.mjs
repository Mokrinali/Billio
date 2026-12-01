// Runs an installed tool with the Billio environment: node scripts/run.mjs <tool> [args...]
import { spawnSync } from 'node:child_process';
import { billioEnv, binEntry, root } from './env.mjs';

const [tool, ...args] = process.argv.slice(2);
const result = spawnSync(process.execPath, [binEntry(tool), ...args], {
  cwd: root,
  env: billioEnv(),
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
