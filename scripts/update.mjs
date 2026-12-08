// Automatic update for copies downloaded as a zip: node scripts/update.mjs
// Billio.cmd runs it before every start. It asks GitHub which release is the latest; if it is newer
// than this copy, it saves a copy of the database, downloads the release and replaces the program
// files. Data is never touched: data/ (database, images, mail key), backups/, .env.
//
// Built so that a half-done update cannot stay half done:
//   - the whole zip is downloaded and checked before anything is written;
//   - .cache/update-pending is written first and removed only by Billio.cmd after the libraries
//     installed fine; while it exists, Billio.cmd installs them again on every start;
//   - package.json (the version) is written last, so if writing stops midway the version is still
//     the old one and the next start simply repeats the update;
//   - files the new version no longer has are removed (a dropped migration must not stay behind).
// Exit code 10: files were updated (Billio.cmd installs the libraries). 0: nothing to do, or the
// update failed and the previous version was put back whole. 11: stopped halfway and could not be
// undone; Billio.cmd does not start (the next start repeats the update).
// Skipped when Billio is already running (its files are in use) and in a git copy (use git pull).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import JSZip from 'jszip';
import { dataDir, dbFile, root } from './env.mjs';

const REPO = 'Mokrinali/Billio';
const UPDATED = 10;
/** Stopped halfway and the old files could not all be put back: Billio.cmd must not start a mix. */
const HALF_DONE = 11;
/** Program folders the update owns: files in them that the new version lacks are deleted. */
const PROGRAM_DIRS = ['client', 'server', 'shared', 'scripts', 'logo'];
/** Never written or deleted by an update. */
const KEEP = new Set(['data', 'backups', 'node_modules', '.cache', '.env', '.git', 'dist']);
export const PENDING = path.join(root, '.cache', 'update-pending');

const log = (georgian, english) => console.log(`  ${georgian}\n  ${english}`);

/** "1.2.3" or "v1.2.3" → [1, 2, 3] */
const parts = (version) => version.replace(/^v/, '').split('.').map((part) => Number.parseInt(part, 10) || 0);
export function newer(candidate, current) {
  const a = parts(candidate);
  const b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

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

/**
 * The latest release's tag, from the address github.com redirects /releases/latest to. Unlike the
 * GitHub API this has no hourly limit per network, which a whole office behind one address would hit.
 */
async function latestTag() {
  const response = await fetch(`https://github.com/${REPO}/releases/latest`, {
    redirect: 'manual',
    headers: { 'User-Agent': 'Billio-updater' },
    signal: AbortSignal.timeout(8000),
  });
  const location = response.headers.get('location') ?? '';
  return /\/releases\/tag\/([^/?#]+)$/.exec(location)?.[1] ?? null;
}

/** Every file below `dir` (relative, with "/"), skipping node_modules and build output. */
function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (KEEP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...listFiles(full, base));
    else result.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return result;
}

async function main() {
  if (process.env.BILLIO_NO_UPDATE || fs.existsSync(path.join(root, '.git'))) return 0;
  // Running already (the window was only minimised): its files are in use, leave them alone.
  if (await portInUse(Number(process.env.BILLIO_API_PORT ?? 3001))) return 0;

  const current = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  let tag;
  try {
    tag = await latestTag();
  } catch {
    return 0; // offline: start the version that is here
  }
  if (!tag || !newer(tag, current)) return 0;
  const version = tag.replace(/^v/, '');

  log(`ახალი ვერსია ${version} (ახლა ${current}). ვაახლებ, მონაცემები უცვლელი დარჩება...`, `New version ${version}. Updating; your data stays as it is...`);

  // 1. The whole release, downloaded and checked before anything is replaced.
  let files;
  try {
    const response = await fetch(`https://github.com/${REPO}/archive/refs/tags/${tag}.zip`, {
      headers: { 'User-Agent': 'Billio-updater' },
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) throw new Error(String(response.status));
    const zip = await JSZip.loadAsync(Buffer.from(await response.arrayBuffer()), { checkCRC32: true });
    const entries = Object.values(zip.files).filter((entry) => !entry.dir);
    const prefix = entries[0]?.name.split('/')[0] + '/'; // GitHub's top folder, "Billio-1.1.0/"
    files = new Map();
    for (const entry of entries) {
      const relative = entry.name.slice(prefix.length);
      // "\" and ":" are path separators on Windows: such a name could land somewhere unexpected.
      if (!relative || /[\\:]/.test(relative) || relative.split('/').some((part) => part === '..' || part === '.' || part === '')) continue;
      // Windows ignores case: "Data/billio.db" is the data folder too.
      if (KEEP.has(relative.split('/')[0].toLowerCase())) continue;
      files.set(relative, await entry.async('nodebuffer'));
    }
    const shipped = JSON.parse(files.get('package.json')?.toString('utf8') ?? '{}').version;
    // A release whose package.json was not bumped would otherwise be installed again on every start.
    if (shipped !== version) throw new Error(`release ${tag} contains version ${shipped}`);
  } catch (error) {
    log('განახლება ვერ ჩამოიტვირთა. ვუშვებ არსებულ ვერსიას.', `The update could not be downloaded (${error.message}). Starting the current version.`);
    return 0;
  }

  // 2. Replace. A copy of the database first; the pending marker before the first file.
  if (fs.existsSync(dbFile)) fs.copyFileSync(dbFile, path.join(dataDir, `billio-before-${tag}.db`));
  fs.mkdirSync(path.dirname(PENDING), { recursive: true });
  fs.writeFileSync(PENDING, version);
  // Every file is saved here before it is replaced or removed, so a failure midway (a file held by an
  // antivirus, a full disk) puts the old version back whole instead of starting a mix of both.
  const rollbackDir = path.join(root, '.cache', 'update-rollback');
  fs.rmSync(rollbackDir, { recursive: true, force: true });
  fs.mkdirSync(rollbackDir, { recursive: true });
  /** @type {{ target: string, saved: string | null }[]} */
  const touched = [];
  const remember = (target) => {
    let saved = null;
    if (fs.existsSync(target)) {
      saved = path.join(rollbackDir, String(touched.length));
      fs.copyFileSync(target, saved);
    }
    touched.push({ target, saved });
  };
  const write = (target, content) => {
    remember(target);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  try {
    for (const [relative, content] of files) {
      if (relative === 'package.json') continue; // last, see below
      const target = path.join(root, ...relative.split('/'));
      // Billio.cmd is running right now and Windows reads it line by line: never rewrite it in place.
      // It switches to Billio.cmd.new itself on its next start.
      if (relative === 'Billio.cmd') {
        if (!fs.existsSync(target) || !fs.readFileSync(target).equals(content)) write(`${target}.new`, content);
        continue;
      }
      if (!fs.existsSync(target) || !fs.readFileSync(target).equals(content)) write(target, content);
    }
    for (const dir of PROGRAM_DIRS) {
      for (const relative of listFiles(path.join(root, dir))) {
        if (files.has(`${dir}/${relative}`)) continue;
        const target = path.join(root, dir, ...relative.split('/'));
        remember(target);
        fs.rmSync(target, { force: true });
      }
    }
    write(path.join(root, 'package.json'), files.get('package.json'));
  } catch (error) {
    let restored = true;
    for (const { target, saved } of touched.reverse()) {
      try {
        if (saved) fs.copyFileSync(saved, target);
        else fs.rmSync(target, { force: true });
      } catch {
        restored = false;
      }
    }
    if (restored) {
      // Back to the old version, whole: its libraries are already installed.
      fs.rmSync(PENDING, { force: true });
      fs.rmSync(rollbackDir, { recursive: true, force: true });
      log(
        'განახლება ვერ დასრულდა (ფაილი შეიძლება სხვა პროგრამას ეჭიროს). წინა ვერსია უცვლელად დავაბრუნე, შემდეგ გაშვებაზე თავიდან ვცდი.',
        `The update could not finish (${error.message}). The previous version was put back; it will be retried on the next start.`,
      );
    } else {
      // The version number is still the old one: the next start repeats the whole update.
      log(
        'განახლება შუაში შეწყდა და წინა ვერსიაც სრულად ვერ დაბრუნდა. დახურე სხვა პროგრამები და გაუშვი Billio თავიდან: განახლება გაგრძელდება.',
        `The update stopped halfway and the previous version could not be fully restored (${error.message}). It will be repeated on the next start.`,
      );
      return HALF_DONE;
    }
    return 0;
  }
  fs.rmSync(rollbackDir, { recursive: true, force: true });
  log(`ფაილები განახლდა. ვერსია ${version}.`, `Files updated to ${version}.`);
  return UPDATED;
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('scripts', 'update.mjs'))) {
  process.exit(await main());
}
