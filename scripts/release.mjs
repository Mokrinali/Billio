// Publishes a release: node scripts/release.mjs <notes.md>
// The version comes from package.json; the git work tree must be clean and pushed.
// Uploads, all to one GitHub release v<version>:
//   Billio.zip              the browser version for Billio.cmd (git archive: export-ignore applies)
//   Billio-Setup.exe        the desktop installer
//   Billio-Setup.exe.blockmap, latest.yml   what the desktop app's updater reads
// It is created as a draft and published only when every file is there, so the zip updater and the
// desktop updater (both follow the "latest" release) never see a release with something missing.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { root } from './env.mjs';

const notes = process.argv[2];
if (!notes || !fs.existsSync(notes)) {
  console.error('usage: node scripts/release.mjs <notes.md>');
  process.exit(1);
}
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const tag = `v${version}`;
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  return (result.stdout ?? '').trim();
};

// The app shows the user "what's new" from shared/src/changelog.ts after the update.
const changelog = fs.readFileSync(path.join(root, 'shared', 'src', 'changelog.ts'), 'utf8');
if (!changelog.includes(`version: '${version}'`)) throw new Error(`Add an entry for ${version} to shared/src/changelog.ts first.`);

if (run('git', ['status', '--porcelain'])) throw new Error('The work tree has uncommitted changes.');
const head = run('git', ['rev-parse', 'HEAD']);
if (run('git', ['rev-parse', 'origin/main']) !== head) throw new Error('Push main first: origin/main is not HEAD.');

const out = path.join(root, '.cache', 'release');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

console.log('== Billio.zip');
run('git', ['archive', '--format=zip', '--prefix=Billio/', '-o', path.join(out, 'Billio.zip'), 'HEAD']);

console.log('== desktop installer');
run(process.execPath, [path.join(root, 'desktop', 'build.mjs')], { stdio: 'inherit', encoding: undefined });
const dist = path.join(root, 'desktop', 'dist');
const latest = fs.readFileSync(path.join(dist, 'latest.yml'), 'utf8');
if (!latest.includes(`version: ${version}`)) throw new Error(`latest.yml is not for ${version}`);
const assets = [
  path.join(out, 'Billio.zip'),
  path.join(dist, 'Billio-Setup.exe'),
  path.join(dist, 'Billio-Setup.exe.blockmap'),
  path.join(dist, 'latest.yml'),
];
for (const file of assets) if (!fs.existsSync(file)) throw new Error(`missing: ${file}`);

console.log(`== GitHub release ${tag} (draft, then published)`);
run('gh', ['release', 'create', tag, '--target', head, '--title', `Billio ${version}`, '--notes-file', notes, '--draft', ...assets]);
run('gh', ['release', 'edit', tag, '--draft=false', '--latest']);
console.log(run('gh', ['release', 'view', tag, '--json', 'url,assets', '--jq', '.url, (.assets[] | .name)']));
