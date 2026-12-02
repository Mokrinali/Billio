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
const clientPort = Number(process.env.BILLIO_CLIENT_PORT ?? 5173);
const apiBusy = await portInUse(apiPort);
const clientBusy = await portInUse(clientPort);
if (apiBusy && clientBusy) {
  console.error(`Billio უკვე გაშვებულია. გახსენი http://127.0.0.1:${clientPort} ან ჯერ გააჩერე ის ფანჯარა (Ctrl+C).`);
  process.exit(1);
}
if (apiBusy || clientBusy) {
  // Only one of the two: another program holds the port.
  console.error(`პორტი ${apiBusy ? apiPort : clientPort} სხვა პროგრამას უკავია. დახურე ის პროგრამა და თავიდან გაუშვი Billio.`);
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

/** Starts a program and resolves true once it is running, false if it could not start. */
function tryStart(command, args) {
  return new Promise((resolve) => {
    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: true });
      child.once('error', () => resolve(false));
      child.once('spawn', () => {
        child.unref();
        resolve(true);
      });
    } catch {
      resolve(false); // some computers refuse at once
    }
  });
}

async function openBrowserWhenReady(url) {
  let ready = false;
  for (let attempt = 0; attempt < 180 && !ready; attempt++) {
    try {
      ready = (await fetch(url)).ok;
    } catch {
      // not up yet
    }
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (!ready) return; // the app did not come up; its window shows why
  // Several ways, since some computers do not allow starting cmd.exe from Node.
  const ways =
    process.platform === 'win32'
      ? [['rundll32.exe', ['url.dll,FileProtocolHandler', url]], ['explorer.exe', [url]], ['cmd.exe', ['/c', 'start', '', url]]]
      : process.platform === 'darwin'
        ? [['open', [url]]]
        : [['xdg-open', [url]]];
  for (const [command, args] of ways) {
    if (await tryStart(command, args)) {
      console.log(`Billio: ${url}`);
      return;
    }
  }
  console.log(`ბრაუზერი თავისით ვერ გაიხსნა. გახსენი ხელით: ${url}`);
}
