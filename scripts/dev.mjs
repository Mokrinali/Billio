// Starts the whole app with one command: npm run dev
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { billioEnv, binEntry, root } from './env.mjs';
import { setup } from './setup.mjs';

setup();

const env = billioEnv();
const children = [];
let stopping = false;

function start(label, cwd, args) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout, child.stderr]) {
    readline.createInterface({ input: stream }).on('line', (line) => {
      console.log(`[${label}] ${line}`);
    });
  }
  child.on('exit', (code) => {
    if (stopping) return;
    console.log(`[${label}] stopped (code ${code})`);
    stop(code ?? 1);
  });
  children.push(child);
}

function stop(code) {
  stopping = true;
  for (const child of children) child.kill();
  process.exit(code);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

start('server', path.join(root, 'server'), [binEntry('tsx'), 'watch', 'src/index.ts']);
start('client', path.join(root, 'client'), [binEntry('vite')]);
