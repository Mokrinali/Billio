// Starts the whole app with one command: npm run dev (Billio.cmd runs node scripts/dev.mjs directly)
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { billioEnv, binEntry, root } from './env.mjs';
import { setup } from './setup.mjs';

// Vite needs Node 20.19+ or 22.12+; say so plainly instead of failing with a cryptic error later.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`Billio-ს სჭირდება Node.js 22.12 ან უფრო ახალი. ახლა დაყენებულია ${process.versions.node}. ჩამოტვირთე: https://nodejs.org`);
  process.exit(1);
}

/** True when something already answers on this port (Billio started in another window). */
function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

// A running server holds Prisma's engine file, and regenerating it would fail with a confusing error.
const apiPort = Number(process.env.BILLIO_API_PORT ?? process.env.PORT ?? 3001);
if (await portInUse(apiPort)) {
  console.error(`Billio უკვე გაშვებულია (პორტი ${apiPort}). გახსენი http://127.0.0.1:5173 ან ჯერ გააჩერე ის ფანჯარა (Ctrl+C).`);
  process.exit(1);
}

setup();

// billioEnv() makes every Node process below load safe-exec.cjs: on computers where starting cmd.exe
// is not allowed, it keeps Vite (and anything else that tries a shell command) from crashing.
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

// Billio.cmd asks for the browser to open by itself once the app answers.
if (process.env.BILLIO_OPEN_BROWSER) void openBrowserWhenReady(`http://127.0.0.1:${process.env.BILLIO_CLIENT_PORT ?? 5173}`);

async function openBrowserWhenReady(url) {
  for (let attempt = 0; attempt < 180; attempt++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  // Several ways, since some computers do not allow starting cmd.exe from Node.
  const ways =
    process.platform === 'win32'
      ? [['rundll32.exe', ['url.dll,FileProtocolHandler', url]], ['explorer.exe', [url]], ['cmd.exe', ['/c', 'start', '', url]]]
      : process.platform === 'darwin'
        ? [['open', [url]]]
        : [['xdg-open', [url]]];
  for (const [command, args] of ways) {
    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: true });
      child.on('error', () => {});
      child.unref();
      console.log(`Billio: ${url}`);
      return;
    } catch {
      // try the next way
    }
  }
  console.log(`ბრაუზერი თავისით ვერ გაიხსნა. გახსენი ხელით: ${url}`);
}
