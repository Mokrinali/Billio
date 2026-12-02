// Opens the desktop app from desktop/stage without an installer (for trying it out):
//   node desktop/build.mjs --no-installer && node desktop/run.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { root } from '../scripts/env.mjs';

// Electron and its build tools are installed in desktop/node_modules (not in the main project).
const require = createRequire(path.join(root, 'desktop', 'package.json'));
const electron = path.join(path.dirname(require.resolve('electron/package.json')), 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
spawn(electron, [path.join(root, 'desktop', 'stage')], { stdio: 'inherit' }).on('exit', (code) => process.exit(code ?? 0));
