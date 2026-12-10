// Backups: one .zip with the database, the uploaded images (logos, signatures, stamps) and the
// key that decrypts saved mail passwords. Restoring replaces all of them.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BackupFileDto, BackupKind } from '@billio/shared';
import { PrismaClient } from '@prisma/client';
import JSZip from 'jszip';
import { prisma } from '../db.ts';
import type { Response } from 'express';
import { HttpError } from '../http.ts';
import { isStoredImagePath } from '../images.ts';
import { asBackgroundJob, waitForIdle } from '../inflight.ts';
import { localMigrations, migrateDatabase } from '../migrate.ts';
import { dataDir, projectRoot, uploadsDir } from '../paths.ts';
import { resetSecretCache } from './secret.ts';

const FORMAT = 1;
const SECRET_FILE = 'secret.key';
/** Automatic backups kept; older automatic ones are deleted. Manual backups are never deleted. */
export const AUTO_BACKUPS_KEPT = 14;

const FILE_PATTERN = /^Billio-(manual|auto|before-restore)-(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})(\d{2})(?:-\d+)?\.zip$/;

interface Manifest {
  app: 'billio';
  format: number;
  kind: BackupKind;
  createdAt: string;
  migrations: string[];
}

// ---------- Paths ----------

export function defaultBackupDir(): string {
  return process.env.BILLIO_BACKUP_DIR ?? path.join(projectRoot, 'backups');
}

export async function backupDir(): Promise<string> {
  // A damaged database must not stop a restore from a file: fall back to the default folder.
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 } }).catch(() => null);
  return settings?.backupDir || defaultBackupDir();
}

/** The SQLite file from DATABASE_URL ("file:D:/Bilio/data/billio.db"). */
function databaseFile(): string {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.startsWith('file:')) throw new Error('DATABASE_URL must point to a SQLite file');
  const file = url.slice('file:'.length).split('?')[0]!;
  return path.isAbsolute(file) ? file : path.resolve(projectRoot, 'server', 'prisma', file);
}


async function appliedMigrations(): Promise<string[]> {
  const rows = await prisma.$queryRawUnsafe<{ migration_name: string }[]>(
    'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
  );
  return rows.map((row) => row.migration_name);
}

// ---------- Listing ----------

const pad = (value: number) => String(value).padStart(2, '0');

function stamp(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** "2026-12-02T08:05:09" in local time, as the list shows it. */
function localDateTime(date: Date): string {
  return `${dayOf(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const dayOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function isBackupFileName(name: string): boolean {
  return FILE_PATTERN.test(name);
}

export async function listBackups(): Promise<BackupFileDto[]> {
  const dir = await backupDir();
  // Missing, or something other than a folder (e.g. an unplugged drive letter now used by a file):
  // the list is empty and the warning explains, the page itself must keep working.
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return [];
  const files: BackupFileDto[] = [];
  for (const name of fs.readdirSync(dir)) {
    const match = FILE_PATTERN.exec(name);
    if (!match) continue;
    const stat = fs.statSync(path.join(dir, name));
    if (!stat.isFile()) continue;
    const [, kind, day, hours, minutes, seconds] = match;
    files.push({ name, kind: kind as BackupKind, createdAt: `${day}T${hours}:${minutes}:${seconds}`, size: stat.size });
  }
  return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
}

export async function backupFilePath(name: string): Promise<string> {
  if (!isBackupFileName(name)) throw new HttpError(404, 'ასლი ვერ მოიძებნა');
  const file = path.join(await backupDir(), name);
  if (!fs.existsSync(file)) throw new HttpError(404, 'ასლი ვერ მოიძებნა');
  return file;
}

// ---------- Creating ----------

function addFolder(zip: JSZip, absolute: string, prefix: string) {
  if (!fs.existsSync(absolute)) return;
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const full = path.join(absolute, entry.name);
    if (entry.isDirectory()) addFolder(zip, full, `${prefix}${entry.name}/`);
    else if (entry.isFile()) zip.file(`${prefix}${entry.name}`, fs.readFileSync(full));
  }
}

/** Writes a new backup into the backup folder and returns it. */
export async function createBackup(kind: BackupKind, now = new Date()): Promise<BackupFileDto> {
  const dir = await backupDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    throw new HttpError(400, `საქაღალდე „${dir}“ ვერ შეიქმნა. შეამოწმე ასლების საქაღალდე.`);
  }

  // VACUUM INTO makes a consistent copy even while the app is using the database.
  // Random part: two backups started in the same millisecond must not share the file.
  const snapshot = path.join(dataDir(), `.backup-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}.db`);
  await prisma.$executeRawUnsafe(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
  try {
    const zip = new JSZip();
    const manifest: Manifest = { app: 'billio', format: FORMAT, kind, createdAt: now.toISOString(), migrations: await appliedMigrations() };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
    zip.file('billio.db', fs.readFileSync(snapshot));
    const secret = path.join(dataDir(), SECRET_FILE);
    if (fs.existsSync(secret)) zip.file(SECRET_FILE, fs.readFileSync(secret));
    addFolder(zip, uploadsDir(), 'uploads/');
    const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });

    let name = `Billio-${kind}-${stamp(now)}.zip`;
    for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `Billio-${kind}-${stamp(now)}-${n}.zip`;
    // Written under a temporary name and renamed when complete: a full disk or an unplugged drive
    // must not leave a cut-off file that looks like a real backup (and pushes good ones out).
    const part = path.join(dir, `${name}.part`);
    try {
      fs.writeFileSync(part, data);
      fs.renameSync(part, path.join(dir, name));
    } catch {
      fs.rmSync(part, { force: true });
      throw new HttpError(400, `ასლი ვერ ჩაიწერა საქაღალდეში „${dir}“.`);
    }
    return { name, kind, createdAt: localDateTime(now), size: data.length };
  } finally {
    fs.rmSync(snapshot, { force: true });
  }
}

// ---------- Automatic backups ----------

/** Deletes automatic backups beyond the newest AUTO_BACKUPS_KEPT. */
export async function pruneAutoBackups(): Promise<void> {
  const dir = await backupDir();
  const auto = (await listBackups()).filter((file) => file.kind === 'auto');
  for (const file of auto.slice(AUTO_BACKUPS_KEPT)) fs.rmSync(path.join(dir, file.name), { force: true });
}

/** Makes the day's automatic backup unless one was already made today. Returns it, or null. */
export async function runAutoBackupIfDue(now = new Date()): Promise<BackupFileDto | null> {
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 } });
  if (settings?.lastAutoBackupAt && dayOf(settings.lastAutoBackupAt) === dayOf(now)) return null;
  const file = await createBackup('auto', now);
  await prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1, lastAutoBackupAt: now }, update: { lastAutoBackupAt: now } });
  await pruneAutoBackups();
  return file;
}

let autoBackupFailure: string | null = null;

/** Why the last automatic backup failed, until one succeeds again. Shown in the app. */
export function autoBackupWarning(): string | null {
  return autoBackupFailure;
}

/** Runs the automatic backup if due and remembers a failure so the user is told about it. */
export async function autoBackupTick(now = new Date()): Promise<void> {
  if (restoring) return;
  try {
    await asBackgroundJob(() => runAutoBackupIfDue(now));
    autoBackupFailure = null;
  } catch (error) {
    console.error('Automatic backup failed:', error);
    const reason = error instanceof HttpError ? ` ${error.message.replace(/ შეამოწმე ასლების საქაღალდე\.$/, '')}` : '';
    autoBackupFailure = `ავტომატური სარეზერვო ასლი ვერ შეიქმნა.${reason} შეამოწმე ასლების საქაღალდე: პარამეტრები → სარეზერვო ასლი.`;
  }
}

/** Checks once at start and then every hour (the app may run for days). */
export function startAutoBackups(): void {
  const tick = () => void autoBackupTick();
  tick();
  setInterval(tick, 60 * 60 * 1000).unref();
}

// ---------- Restoring ----------

let restoring = false;

/** True while a restore is replacing the database; the API answers "wait" meanwhile. */
export function isRestoring(): boolean {
  return restoring;
}

const NOT_A_BACKUP = 'ეს ფაილი Billio-ს ასლი არ არის, ან დაზიანებულია.';

interface Archive {
  manifest: Manifest;
  database: Buffer;
  secret: Buffer | null;
  uploads: { relative: string; data: Buffer }[];
}

/** SQLite header, a valid page size, and a whole number of pages. */
function looksLikeSqlite(data: Buffer): boolean {
  if (data.length < 512 || data.subarray(0, 16).toString('latin1') !== 'SQLite format 3\0') return false;
  const raw = data.readUInt16BE(16);
  const pageSize = raw === 1 ? 65536 : raw;
  return pageSize >= 512 && (pageSize & (pageSize - 1)) === 0 && data.length % pageSize === 0;
}

const TOO_NEW = 'ასლი შექმნილია Billio-ს უფრო ახალი ვერსიით. ჯერ განაახლე პროგრამა.';
const REQUIRED_TABLES = ['_prisma_migrations', 'Company', 'Invoice', 'Customer', 'Product', 'AppSettings'];

/**
 * Opens the backup's database from a temporary file before anything is replaced: it must be
 * readable end to end and have Billio's tables. Returns the migrations really applied in it
 * (the manifest is only a label and could be wrong).
 */
async function inspectDatabase(database: Buffer, notValid = NOT_A_BACKUP): Promise<string[]> {
  const file = path.join(dataDir(), `.restore-check-${process.pid}-${randomBytes(4).toString('hex')}.db`);
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(file, database);
  const client = new PrismaClient({ datasourceUrl: `file:${file.replace(/\\/g, '/')}` });
  try {
    const check = await client.$queryRawUnsafe<{ integrity_check: string }[]>('PRAGMA integrity_check');
    if (check.length !== 1 || check[0]?.integrity_check !== 'ok') throw new HttpError(400, notValid);
    const tables = new Set(
      (await client.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type = 'table'")).map((row) => row.name),
    );
    if (REQUIRED_TABLES.some((table) => !tables.has(table))) throw new HttpError(400, notValid);
    const rows = await client.$queryRawUnsafe<{ migration_name: string }[]>(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
    );
    return rows.map((row) => row.migration_name);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, notValid);
  } finally {
    await client.$disconnect();
    await retry(() => fs.rmSync(file, { force: true }));
  }
}

/** Unpacked size limit for a backup: far above a real one (database plus images). */
const MAX_UNPACKED_BYTES = 1024 * 1024 * 1024;

/** The unpacked size a zip entry declares (JSZip keeps it from the zip's directory). */
function declaredSize(entry: JSZip.JSZipObject): number {
  const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
  if (typeof size !== 'number' || !Number.isFinite(size)) return 0;
  // JSZip reads the 32-bit field as signed: sizes from 2 GB up come out negative.
  return size < 0 ? size + 2 ** 32 : size;
}

async function readArchive(data: Buffer): Promise<Archive> {
  let zip: JSZip;
  try {
    // First only the directory: a small zip can unpack into gigabytes and exhaust the memory, so the
    // sizes it declares are checked before anything is unpacked.
    const directory = await JSZip.loadAsync(data);
    const unpackedSize = Object.values(directory.files).reduce((sum, entry) => sum + declaredSize(entry), 0);
    if (unpackedSize > MAX_UNPACKED_BYTES) throw new HttpError(400, 'ასლის ფაილი ძალიან დიდია.');
    // checkCRC32 unpacks every entry to verify it: a damaged download is refused here.
    zip = await JSZip.loadAsync(data, { checkCRC32: true });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, NOT_A_BACKUP);
  }

  let manifest: Manifest;
  let database: Buffer | undefined;
  try {
    manifest = JSON.parse((await zip.file('manifest.json')?.async('string')) ?? '') as Manifest;
    database = await zip.file('billio.db')?.async('nodebuffer');
  } catch {
    throw new HttpError(400, NOT_A_BACKUP);
  }
  if (manifest?.app !== 'billio' || !database) throw new HttpError(400, NOT_A_BACKUP);
  if (manifest.format > FORMAT) throw new HttpError(409, TOO_NEW);

  const uploads: Archive['uploads'] = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !entry.name.startsWith('uploads/')) continue;
    uploads.push({ relative: entry.name.slice('uploads/'.length), data: await entry.async('nodebuffer') });
  }
  const secret = (await zip.file(SECRET_FILE)?.async('nodebuffer')) ?? null;
  return checkArchive({ manifest, database, secret, uploads });
}

/** Only plain relative paths: nothing may land outside the uploads folder. */
const isSafeUploadPath = (relative: string) =>
  /^[\w.-]+(\/[\w.-]+)*$/.test(relative) && !relative.split('/').some((part) => part === '..' || part === '.');

/** The checks every source of data goes through before anything is replaced. */
async function checkArchive(archive: Archive, notValid = NOT_A_BACKUP): Promise<Archive> {
  if (!looksLikeSqlite(archive.database)) throw new HttpError(400, notValid);
  archive.manifest.migrations = await inspectDatabase(archive.database, notValid);
  const known = new Set(localMigrations());
  if (archive.manifest.migrations.some((name) => !known.has(name))) throw new HttpError(409, TOO_NEW);
  if (archive.uploads.some((file) => !isSafeUploadPath(file.relative))) throw new HttpError(400, notValid);
  return archive;
}

// ---------- Bringing data over from an older Billio (the zip version, Billio.cmd) ----------

const NOT_OLD_BILLIO = 'ამ საქაღალდეში Billio-ს მონაცემები ვერ მოიძებნა. აირჩიე ძველი Billio-ს საქაღალდე (სადაც Billio.cmd დევს).';

/** The data folder of an older Billio: given its main folder (with data\billio.db) or the data folder itself. */
function oldDataFolder(dir: string): string | null {
  for (const candidate of [path.join(dir, 'data'), dir]) {
    try {
      if (fs.statSync(path.join(candidate, 'billio.db')).isFile()) return candidate;
    } catch {
      // not here
    }
  }
  return null;
}

/** The real location of a path (8.3 short names, junctions, subst drives resolved), compared without case. */
function realKey(target: string): string {
  let resolved = path.resolve(target);
  try {
    resolved = fs.realpathSync.native(resolved);
  } catch {
    // does not exist (yet): compare the plain path
  }
  return resolved.toLowerCase();
}

const samePath = (a: string, b: string) => realKey(a) === realKey(b);

const TOO_BIG_OLD = 'ძველი Billio-ს მონაცემები ძალიან დიდია.';
const OLD_CHANGED = 'ძველი Billio ახლა მონაცემებს ინახავს. დახურე ძველი Billio და სცადე თავიდან.';

/**
 * A consistent copy of the old database. The file and its journal (present while the old Billio is
 * saving, or left behind if it was cut off) are copied aside and opened with SQLite there, which
 * finishes or undoes the interrupted save; VACUUM INTO then writes a clean copy. If the old files
 * changed while being copied, the copy is not trusted.
 */
async function snapshotOldDatabase(folder: string): Promise<Buffer> {
  const source = path.join(folder, 'billio.db');
  const journal = `${source}-journal`;
  const signature = () =>
    [source, journal].map((file) => {
      try {
        const stat = fs.statSync(file);
        return `${stat.size}:${stat.mtimeMs}`;
      } catch {
        return '-';
      }
    }).join('|');

  const sizeOf = (file: string) => (fs.existsSync(file) ? fs.statSync(file).size : 0);
  if (sizeOf(source) + sizeOf(journal) > MAX_UNPACKED_BYTES) throw new HttpError(400, TOO_BIG_OLD);

  const work = path.join(dataDir(), `.import-${process.pid}-${randomBytes(4).toString('hex')}`);
  fs.mkdirSync(work, { recursive: true });
  try {
    const before = signature();
    await fs.promises.copyFile(source, path.join(work, 'old.db'));
    if (fs.existsSync(journal)) await fs.promises.copyFile(journal, path.join(work, 'old.db-journal'));
    if (signature() !== before) throw new HttpError(409, OLD_CHANGED);
    // The copy must be a database before SQLite is let at it (it would otherwise make an empty one).
    const head = Buffer.alloc(16);
    const handle = await fs.promises.open(path.join(work, 'old.db'), 'r');
    try {
      await handle.read(head, 0, 16, 0);
    } finally {
      await handle.close();
    }
    if (head.toString('latin1') !== 'SQLite format 3\0') throw new HttpError(400, NOT_OLD_BILLIO);

    const clean = path.join(work, 'clean.db');
    const client = new PrismaClient({ datasourceUrl: `file:${path.join(work, 'old.db').replace(/\\/g, '/')}?connection_limit=1` });
    try {
      await client.$executeRawUnsafe(`VACUUM INTO '${clean.replace(/'/g, "''")}'`);
    } catch {
      throw new HttpError(400, NOT_OLD_BILLIO);
    } finally {
      await client.$disconnect();
    }
    return await fs.promises.readFile(clean);
  } finally {
    await retry(() => fs.rmSync(work, { recursive: true, force: true }));
  }
}

/** Reads an older Billio's data folder into the same shape as a backup. Nothing is changed there. */
async function readOldFolder(dir: string): Promise<Archive> {
  const folder = oldDataFolder(dir);
  if (!folder) throw new HttpError(400, NOT_OLD_BILLIO);
  if (samePath(folder, dataDir()) || samePath(path.join(folder, 'billio.db'), databaseFile())) {
    throw new HttpError(400, 'ეს ამ პროგრამის საკუთარი მონაცემებია. აირჩიე ძველი Billio-ს საქაღალდე.');
  }

  const database = await snapshotOldDatabase(folder);
  const secretFile = path.join(folder, SECRET_FILE);
  // The key is 64 hex characters (see secret.ts). A damaged one is left behind: taking it would make
  // every mail password here unreadable, while without it only the old copy's password is lost.
  let secret: Buffer | null = null;
  if (fs.existsSync(secretFile) && fs.statSync(secretFile).size <= 1024) {
    const content = await fs.promises.readFile(secretFile);
    if (/^[0-9a-f]{64}$/i.test(content.toString('utf8').trim())) secret = content;
  }

  // Only the images Billio itself stores (company-N/logo-123.png ...); anything else in the folder,
  // e.g. "logo - Copy.png" someone dropped there, is not Billio's and is left out.
  const uploads: Archive['uploads'] = [];
  let total = database.length;
  const uploadsRoot = path.join(folder, 'uploads');
  let companies: fs.Dirent[] = [];
  try {
    companies = fs.readdirSync(uploadsRoot, { withFileTypes: true });
  } catch {
    // no images
  }
  for (const company of companies) {
    if (!company.isDirectory()) continue;
    let files: fs.Dirent[];
    try {
      files = fs.readdirSync(path.join(uploadsRoot, company.name), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const file of files) {
      const relative = `${company.name}/${file.name}`;
      if (!file.isFile() || !isStoredImagePath(relative)) continue;
      const full = path.join(uploadsRoot, company.name, file.name);
      total += fs.statSync(full).size;
      if (total > MAX_UNPACKED_BYTES) throw new HttpError(400, TOO_BIG_OLD);
      uploads.push({ relative, data: await fs.promises.readFile(full) });
    }
  }
  const manifest: Manifest = { app: 'billio', format: FORMAT, kind: 'manual', createdAt: new Date().toISOString(), migrations: [] };
  return checkArchive({ manifest, database, secret, uploads }, NOT_OLD_BILLIO);
}

export interface OldInstallation {
  dir: string;
  /** When its database last changed: local time, "2026-12-02T08:05:09". */
  modifiedAt: string;
}

/** Folders never worth looking into: system folders, program folders and packages. */
const SKIP = new Set(['node_modules', '.git', '.cache', 'windows', 'program files', 'program files (x86)', 'programdata', 'appdata', '$recycle.bin', 'system volume information']);

/**
 * Looks for older Billio copies (a folder with Billio.cmd and data\billio.db) in the usual places:
 * the desktop, Downloads, Documents, the home folder and the root of each drive, a few levels deep.
 */
export interface OldSearchResult {
  found: OldInstallation[];
  /** The time limit was reached before every place was looked at. */
  incomplete: boolean;
}

/** Folders looked at per starting place, and the whole search's time limit. */
const SEARCH_FOLDERS_PER_ROOT = 5_000;
const SEARCH_TIME_MS = 5_000;

/** Resolves to the promise's value, or to `fallback` after `ms` (a hung network drive must not block). */
function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * Looks for older Billio copies (a folder with Billio.cmd and data\billio.db) in the usual places:
 * the desktop, Downloads, Documents, the home folder and the root of each drive, a few levels deep.
 * Asynchronous and time-limited: in the desktop app the server shares the window's process, so a
 * slow or disconnected drive must never freeze it.
 */
export async function findOldInstallations(): Promise<OldSearchResult> {
  const deadline = Date.now() + SEARCH_TIME_MS;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  const roots: string[] = [];
  // Tests search only their own folders, never the computer's real ones.
  const only = process.env.BILLIO_OLD_SEARCH_ROOTS;
  if (only) {
    roots.push(...only.split(path.delimiter).filter(Boolean));
  } else {
    // The likeliest places first, so they are covered even if time runs out on the drives.
    // OneDrive folders may be named after the company ("OneDrive - Gravita"): Windows names them.
    const oneDrives = [process.env.OneDrive, process.env.OneDriveCommercial, process.env.OneDriveConsumer, home && path.join(home, 'OneDrive')].filter(
      (dir): dir is string => Boolean(dir),
    );
    if (home) for (const name of ['Desktop', 'Downloads', 'Documents']) roots.push(path.join(home, name));
    for (const oneDrive of oneDrives) for (const name of ['Desktop', 'Documents', 'Downloads', '']) roots.push(path.join(oneDrive, name));
    if (home) roots.push(home);
    if (process.platform === 'win32') for (let code = 67; code <= 90; code++) roots.push(`${String.fromCharCode(code)}:\\`);
  }

  const found = new Map<string, OldInstallation>();
  const seen = new Set<string>();
  let incomplete = false;
  const ownData = realKey(dataDir());

  // Breadth first per starting place: shallow folders of every place before deep ones.
  for (const root of roots) {
    let queue: { dir: string; depth: number }[] = [{ dir: root, depth: 3 }];
    let budget = SEARCH_FOLDERS_PER_ROOT;
    while (queue.length > 0 && budget > 0) {
      if (Date.now() > deadline) {
        incomplete = true;
        break;
      }
      const next: typeof queue = [];
      for (const { dir, depth } of queue) {
        if (budget-- <= 0 || Date.now() > deadline) break;
        const key = path.resolve(dir).toLowerCase();
        if (seen.has(key)) continue; // e.g. Desktop reached again from the home folder
        seen.add(key);
        const entries = await within(fs.promises.readdir(dir, { withFileTypes: true }), Math.max(0, deadline - Date.now()), null);
        if (!entries) continue;
        if (entries.some((entry) => entry.isFile() && entry.name.toLowerCase() === 'billio.cmd')) {
          const stat = await fs.promises.stat(path.join(dir, 'data', 'billio.db')).catch(() => null);
          // A copy that was never started has no database: nothing to bring over.
          if (stat?.isFile() && realKey(path.join(dir, 'data')) !== ownData) {
            found.set(realKey(dir), { dir: path.resolve(dir), modifiedAt: localDateTime(stat.mtime) });
          }
          continue;
        }
        if (depth === 0) continue;
        for (const entry of entries) {
          if (entry.isDirectory() && !SKIP.has(entry.name.toLowerCase())) next.push({ dir: path.join(dir, entry.name), depth: depth - 1 });
        }
      }
      queue = next;
    }
    if (Date.now() > deadline) {
      incomplete = true;
      break;
    }
  }
  return { found: [...found.values()].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)), incomplete };
}

/** Replaces the data with an older Billio's, the same way a restore does (with a safety backup first). */
export async function importOldInstallation(dir: string, ownRequest?: Response): Promise<RestoreResult> {
  return restoreFrom(() => readOldFolder(dir), dir, ownRequest, IMPORT_WORDS);
}

async function retry<T>(action: () => T): Promise<T> {
  // Windows may hold the file for a moment after the database is closed.
  for (let attempt = 0; ; attempt++) {
    try {
      return action();
    } catch (error) {
      if (attempt >= 20) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/** Puts the archive's files in place. The database connection must be closed. */
async function applyArchive(archive: Archive): Promise<void> {
  const dbFile = databaseFile();
  const temporary = `${dbFile}.restoring`;
  fs.writeFileSync(temporary, archive.database);
  try {
    for (const suffix of ['-journal', '-wal', '-shm']) await retry(() => fs.rmSync(dbFile + suffix, { force: true }));
    await retry(() => fs.renameSync(temporary, dbFile));
  } finally {
    fs.rmSync(temporary, { force: true });
  }

  // The images are written to a new folder first and swapped in by renaming, so a file held open
  // (antivirus, a preview) cannot leave the current images half deleted.
  const uploads = uploadsDir();
  const incoming = `${uploads}.restoring`;
  const outgoing = `${uploads}.old`;
  fs.rmSync(incoming, { recursive: true, force: true });
  fs.mkdirSync(incoming, { recursive: true });
  for (const file of archive.uploads) {
    const target = path.join(incoming, ...file.relative.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.data);
  }
  await retry(() => fs.rmSync(outgoing, { recursive: true, force: true }));
  if (fs.existsSync(uploads)) await retry(() => fs.renameSync(uploads, outgoing));
  await retry(() => fs.renameSync(incoming, uploads));
  // Only leftovers now; if one is still held open it is removed on the next restore.
  fs.rmSync(outgoing, { recursive: true, force: true, maxRetries: 3 });
  if (archive.secret) {
    fs.writeFileSync(path.join(dataDir(), SECRET_FILE), archive.secret);
    // The old key is cached in memory; without this, passwords would be encrypted with the wrong key.
    resetSecretCache();
  }

  // An older backup gets the newer tables and columns added.
  // Done by the app itself (see migrate.ts), so it also works in the desktop version.
  const missing = localMigrations().filter((name) => !archive.manifest.migrations.includes(name));
  if (missing.length > 0) await migrateDatabase(dbFile);
}

export interface RestoreResult {
  restoredFrom: string;
  /** Backup of the state just before the restore, in case it was a mistake. Null when the current database was unreadable. */
  safetyBackup: string | null;
}

/** True when the open database answers and passes SQLite's quick check. */
async function databaseHealthy(): Promise<boolean> {
  try {
    const rows = await prisma.$queryRawUnsafe<{ quick_check: string }[]>('PRAGMA quick_check');
    return rows.length === 1 && rows[0]?.quick_check === 'ok';
  } catch {
    return false;
  }
}

/** A real query against the restored data: proves the swapped-in database works. */
async function smokeTest(): Promise<void> {
  await prisma.$connect();
  await prisma.company.count();
  await prisma.appSettings.findFirst();
}

/**
 * Replaces the database and images with the backup's. First saves the current state as a
 * "before-restore" backup; if anything fails midway, that state is put back.
 * This computer's backup folder setting is kept.
 */
export async function restoreBackup(data: Buffer, label: string, ownRequest?: Response): Promise<RestoreResult> {
  return restoreFrom(() => readArchive(data), label, ownRequest, RESTORE_WORDS);
}

/** The words the messages use: the user pressed "restore" or "bring over", and is told about that. */
interface ActionWords {
  noun: string;
  before: string;
  retry: string;
}
const RESTORE_WORDS: ActionWords = { noun: 'აღდგენა', before: 'აღდგენამდე', retry: 'სცადე სხვა ასლით.' };
const IMPORT_WORDS: ActionWords = { noun: 'გადმოტანა', before: 'გადმოტანამდე', retry: 'სცადე თავიდან.' };

async function restoreFrom(read: () => Promise<Archive>, label: string, ownRequest: Response | undefined, words: ActionWords): Promise<RestoreResult> {
  // Set before the first await, so two restores started together cannot both pass.
  if (restoring) throw new HttpError(409, 'მონაცემების აღდგენა ან გადმოტანა უკვე მიმდინარეობს. დაელოდე დასრულებას.');
  restoring = true;
  try {
    const archive = await read();

    let safety: BackupFileDto | null = null;
    let safetyArchive: Archive | null = null;
    try {
      safety = await createBackup('before-restore');
      safetyArchive = await readArchive(fs.readFileSync(path.join(await backupDir(), safety.name)));
    } catch (error) {
      // A working database is never replaced without a copy. A damaged one has nothing worth keeping,
      // and refusing here would leave the user stuck with it.
      if (await databaseHealthy()) throw error;
      console.error('The current database is damaged; restoring without a safety copy:', error);
    }
    const keep = await prisma.appSettings.findUnique({ where: { id: 1 } }).catch(() => null);

    // New requests are already refused; let the ones still running (a PDF, a mail) finish first.
    if (!(await waitForIdle(ownRequest, 30_000))) {
      throw new HttpError(503, `პროგრამა ახლა სხვა სამუშაოს ასრულებს (მაგ. PDF ან მეილი). სცადე ${words.noun} რამდენიმე წამში.`);
    }
    await prisma.$disconnect();
    try {
      await applyArchive(archive);
      await smokeTest();
    } catch (error) {
      console.error('Restore failed:', error);
      await prisma.$disconnect();
      if (safetyArchive && safety) {
        try {
          await applyArchive(safetyArchive);
        } catch (rollbackError) {
          console.error('Putting the previous data back failed too:', rollbackError);
          await prisma.$connect().catch(() => {});
          throw new HttpError(
            500,
            `${words.noun} ვერ მოხერხდა და წინა მდგომარეობის დაბრუნებაც ჩაიშალა. შენი მონაცემები შენახულია ასლში „${safety.name}“: დახურე სხვა პროგრამები, რომლებიც Billio-ს ფაილებს იყენებს, გაუშვი Billio თავიდან და აღადგინე ეს ასლი.`,
          );
        }
        await prisma.$connect();
        throw new HttpError(500, `${words.noun} ვერ მოხერხდა. მონაცემები დარჩა ისე, როგორც ${words.before} იყო.`);
      }
      await prisma.$connect();
      throw new HttpError(500, `${words.noun} ვერ მოხერხდა. ${words.retry}`);
    }

    // Settings of this computer, not of the data: they survive a restore (so does the "what's new" seen).
    const local = { backupDir: keep?.backupDir ?? '', lastAutoBackupAt: keep?.lastAutoBackupAt ?? null, seenVersion: keep?.seenVersion ?? '' };
    await prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1, ...local }, update: local });
    return { restoredFrom: label, safetyBackup: safety?.name ?? null };
  } finally {
    restoring = false;
  }
}
