// Automatic update for copies downloaded as a zip: node scripts/update.mjs
// Billio.cmd runs it before every start. It asks GitHub for the latest release; if it is newer than
// this copy, it saves a copy of the database, downloads the release and replaces the program files.
// Data is never touched: data/ (database, images, mail key), backups/, .env.
// Exit code 10 means "updated" (Billio.cmd then reinstalls the libraries); 0 means nothing to do.
// A copy managed with git (a developer's) is never updated here: use git pull.
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { dataDir, dbFile, root } from './env.mjs';

const REPO = 'Mokrinali/Billio';
const KEEP = new Set(['data', 'backups', 'node_modules', '.cache', '.env', '.git']);
const UPDATED = 10;

const log = (georgian, english) => console.log(`  ${georgian}\n  ${english}`);

/** "1.2.3" or "v1.2.3" → [1, 2, 3] */
const parts = (version) => version.replace(/^v/, '').split('.').map((part) => Number.parseInt(part, 10) || 0);
function newer(candidate, current) {
  const a = parts(candidate);
  const b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

async function main() {
  if (process.env.BILLIO_NO_UPDATE || fs.existsSync(path.join(root, '.git'))) return 0;

  const current = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  let release;
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Billio-updater' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return 0;
    release = await response.json();
  } catch {
    return 0; // offline: start the version that is here
  }
  if (!release?.tag_name || !newer(release.tag_name, current)) return 0;

  log(`ახალი ვერსია ${release.tag_name.replace(/^v/, '')} (ახლა ${current}). ვაახლებ, მონაცემები უცვლელი დარჩება...`, `New version ${release.tag_name}. Updating; your data stays as it is...`);

  // A plain copy of the database first, so an update can never cost data.
  if (fs.existsSync(dbFile)) {
    fs.copyFileSync(dbFile, path.join(dataDir, `billio-before-${release.tag_name}.db`));
  }

  let zip;
  try {
    const response = await fetch(release.zipball_url, { headers: { 'User-Agent': 'Billio-updater' }, signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(String(response.status));
    zip = await JSZip.loadAsync(Buffer.from(await response.arrayBuffer()), { checkCRC32: true });
  } catch {
    log('განახლება ვერ ჩამოიტვირთა. ვუშვებ არსებულ ვერსიას.', 'The update could not be downloaded. Starting the current version.');
    return 0;
  }

  // GitHub puts everything in one top folder ("Mokrinali-Billio-1a2b3c4/").
  const files = Object.values(zip.files).filter((entry) => !entry.dir);
  const prefix = files[0]?.name.split('/')[0] + '/';
  const written = [];
  for (const entry of files) {
    const relative = entry.name.slice(prefix.length);
    const top = relative.split('/')[0];
    if (!relative || KEEP.has(top) || relative.split('/').some((part) => part === '..')) continue;
    const content = await entry.async('nodebuffer');
    const target = path.join(root, ...relative.split('/'));
    // Billio.cmd is running right now and Windows reads it line by line: never rewrite it in place.
    // It picks up Billio.cmd.new itself on its next start.
    if (relative === 'Billio.cmd') {
      if (!fs.existsSync(target) || !fs.readFileSync(target).equals(content)) fs.writeFileSync(`${target}.new`, content);
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    written.push(relative);
  }
  log(`განახლდა ${written.length} ფაილი. ახლა ვერსია ${release.tag_name.replace(/^v/, '')}.`, `Updated ${written.length} files.`);
  return UPDATED;
}

process.exit(await main());
