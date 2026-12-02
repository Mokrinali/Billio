// Builds the desktop app: node desktop/build.mjs [--no-installer]
//   1. the screens (vite build → client/dist)
//   2. the server and the Electron main file, each bundled into one file (esbuild)
//   3. everything the app needs in desktop/stage: screens, migrations, fonts, icon, Prisma client
//   4. the Windows installer (electron-builder) in desktop/dist: Billio-Setup-<version>.exe
// --no-installer stops after step 3 (enough for: node desktop/run.mjs).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { billioEnv, binEntry, root } from '../scripts/env.mjs';

// Electron and its build tools are installed in desktop/node_modules (not in the main project).
const require = createRequire(path.join(root, 'desktop', 'package.json'));
const desktopDir = path.join(root, 'desktop');
const stage = path.join(desktopDir, 'stage');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const withInstaller = !process.argv.includes('--no-installer');
Object.assign(process.env, billioEnv(), {
  ELECTRON_CACHE: path.join(root, '.cache', 'electron'),
  ELECTRON_BUILDER_CACHE: path.join(root, '.cache', 'electron-builder'),
});

// electron-builder unpacks helper scripts (CommonJS) into its cache, which sits inside this project
// whose package.json says "type": "module". A package.json of its own keeps them CommonJS.
fs.mkdirSync(process.env.ELECTRON_BUILDER_CACHE, { recursive: true });
fs.writeFileSync(path.join(process.env.ELECTRON_BUILDER_CACHE, 'package.json'), '{ "type": "commonjs" }\n');

const step = (title) => console.log(`\n== ${title}`);
function run(args, cwd = root) {
  const result = spawnSync(process.execPath, args, { cwd, env: process.env, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`failed: ${args.join(' ')}`);
}
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true });

// ---------- 1. Screens ----------
step('screens (vite build)');
run([binEntry('vite'), 'build'], path.join(root, 'client'));

// ---------- 2. Server and main file ----------
step('server and main file (esbuild)');
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
const esbuild = require(require.resolve('esbuild', { paths: [path.dirname(require.resolve('vite/package.json'))] }));
// CommonJS packages inside an ES module bundle still call require() and use __dirname.
const banner = [
  "import { createRequire as __billioCreateRequire } from 'node:module';",
  "import { fileURLToPath as __billioFileURLToPath } from 'node:url';",
  "import { dirname as __billioDirname } from 'node:path';",
  'const require = __billioCreateRequire(import.meta.url);',
  'const __filename = __billioFileURLToPath(import.meta.url);',
  'const __dirname = __billioDirname(__filename);',
].join('\n');
const common = { bundle: true, platform: 'node', format: 'esm', target: 'node22', banner: { js: banner }, logLevel: 'warning', legalComments: 'none' };
esbuild.buildSync({
  ...common,
  entryPoints: [path.join(root, 'server', 'src', 'desktop.ts')],
  outfile: path.join(stage, 'server.mjs'),
  // The database client loads its engine from node_modules; Playwright is the browser version's PDF tool.
  external: ['@prisma/client', '.prisma/client', 'playwright', 'playwright-core', 'electron'],
});
esbuild.buildSync({
  ...common,
  entryPoints: [path.join(desktopDir, 'main.mjs')],
  outfile: path.join(stage, 'main.mjs'),
  external: ['electron'],
});

// ---------- 3. Files beside them ----------
step('files');
copyDir(path.join(root, 'client', 'dist'), path.join(stage, 'client'));
copyDir(path.join(root, 'server', 'prisma', 'migrations'), path.join(stage, 'migrations'));
fs.mkdirSync(path.join(stage, 'fonts'), { recursive: true });
for (const pkg of ['noto-sans', 'noto-sans-georgian']) {
  const files = path.join(path.dirname(require.resolve(`@fontsource/${pkg}/package.json`)), 'files');
  for (const name of fs.readdirSync(files)) {
    // Only what server/src/document/fonts.ts uses: four subsets in three weights.
    if (/-(latin|latin-ext|cyrillic|georgian)-(400|600|700)-normal\.woff2$/.test(name)) fs.copyFileSync(path.join(files, name), path.join(stage, 'fonts', name));
  }
}
fs.copyFileSync(path.join(desktopDir, 'icon.png'), path.join(stage, 'icon.png'));

// The database client: the package and the code generated for this schema (with the Windows engine).
const prismaClientDir = path.dirname(require.resolve('@prisma/client/package.json', { paths: [path.join(root, 'server')] }));
const generatedDir = path.join(path.dirname(prismaClientDir), '..', '.prisma', 'client');
copyDir(prismaClientDir, path.join(stage, 'node_modules', '@prisma', 'client'));
copyDir(generatedDir, path.join(stage, 'node_modules', '.prisma', 'client'));
// The app uses the native SQLite engine: the WebAssembly engines for other databases (about 70 MB)
// and the source maps are left out.
const runtimeDir = path.join(stage, 'node_modules', '@prisma', 'client', 'runtime');
for (const name of fs.readdirSync(runtimeDir)) {
  if (/wasm-base64|\.map$/.test(name)) fs.rmSync(path.join(runtimeDir, name), { force: true });
}
// Only the engine for this computer is needed; others would only make the installer bigger.
for (const name of fs.readdirSync(path.join(stage, 'node_modules', '.prisma', 'client'))) {
  const unneeded = (/^query_engine-/.test(name) && !/windows/.test(name)) || /\.tmp\d*$/.test(name); // other systems' engines, leftovers of prisma generate
  if (unneeded) fs.rmSync(path.join(stage, 'node_modules', '.prisma', 'client', name), { force: true });
}

fs.writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify(
    { name: 'billio', productName: 'Billio', version, description: 'Billio — ინვოისების პროგრამა', author: 'GRAVITA', main: 'main.mjs', type: 'module' },
    null,
    2,
  ),
);
console.log('stage ready:', stage);
if (!withInstaller) process.exit(0);

// ---------- 4. Installer ----------
step('installer (electron-builder)');
const builder = require('electron-builder');
const electronVersion = require('electron/package.json').version;
await builder.build({
  targets: builder.Platform.WINDOWS.createTarget(['nsis'], builder.Arch.x64),
  publish: 'never',
  config: {
    appId: 'ge.gravita.billio',
    productName: 'Billio',
    copyright: 'GRAVITA',
    electronVersion,
    electronDist: path.join(path.dirname(require.resolve('electron/package.json')), 'dist'),
    directories: { app: stage, output: path.join(desktopDir, 'dist'), buildResources: desktopDir },
    // node_modules is left out of "files" by electron-builder's own rules, so the Prisma client goes
    // in as an extra resource, into the same place (resources/app/node_modules).
    files: ['**/*', '!node_modules/**'],
    extraResources: [{ from: path.join(stage, 'node_modules'), to: 'app/node_modules', filter: ['**/*', '**/.prisma/**', '.prisma/**'] }],
    asar: false,
    // Electron's own interface strings (system dialogs); Billio's screens are Georgian regardless.
    electronLanguages: ['en-US'],
    // The stage already holds the only package the app needs at run time (the Prisma client).
    // Returning false tells electron-builder not to collect or install packages itself, which would
    // start npm (and npm cannot start cmd.exe on some computers).
    npmRebuild: true,
    beforeBuild: async () => false,
    nodeGypRebuild: false,
    // Updates come from the GitHub releases (electron-updater reads this from app-update.yml).
    publish: [{ provider: 'github', owner: 'Mokrinali', repo: 'Billio' }],
    win: { target: 'nsis', icon: path.join(desktopDir, 'icon.png'), artifactName: 'Billio-Setup.${ext}' },
    // One click, for this user only: no admin rights needed (locked-down PCs), and updates install
    // quietly instead of showing the setup wizard again.
    nsis: {
      oneClick: true,
      perMachine: false,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: 'Billio',
      deleteAppDataOnUninstall: false,
    },
  },
});
// A fixed name, so .../releases/latest/download/Billio-Setup.exe always points at the newest one.
console.log('\ninstaller:', path.join(desktopDir, 'dist', 'Billio-Setup.exe'));
