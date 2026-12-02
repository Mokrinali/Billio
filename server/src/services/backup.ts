// Backups: one .zip with the database, the uploaded images (logos, signatures, stamps) and the
// key that decrypts saved mail passwords. Restoring replaces all of them.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BackupFileDto, BackupKind } from '@billio/shared';
import { PrismaClient } from '@prisma/client';
import JSZip from 'jszip';
import { binEntry } from '../../../scripts/env.mjs';
import { prisma } from '../db.ts';
import type { Response } from 'express';
import { HttpError } from '../http.ts';
import { asBackgroundJob, waitForIdle } from '../inflight.ts';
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

function localMigrations(): string[] {
  const dir = path.join(projectRoot, 'server', 'prisma', 'migrations');
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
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
async function inspectDatabase(database: Buffer): Promise<string[]> {
  const file = path.join(dataDir(), `.restore-check-${process.pid}-${randomBytes(4).toString('hex')}.db`);
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(file, database);
  const client = new PrismaClient({ datasourceUrl: `file:${file.replace(/\\/g, '/')}` });
  try {
    const check = await client.$queryRawUnsafe<{ integrity_check: string }[]>('PRAGMA integrity_check');
    if (check.length !== 1 || check[0]?.integrity_check !== 'ok') throw new HttpError(400, NOT_A_BACKUP);
    const tables = new Set(
      (await client.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type = 'table'")).map((row) => row.name),
    );
    if (REQUIRED_TABLES.some((table) => !tables.has(table))) throw new HttpError(400, NOT_A_BACKUP);
    const rows = await client.$queryRawUnsafe<{ migration_name: string }[]>(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
    );
    return rows.map((row) => row.migration_name);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, NOT_A_BACKUP);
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
  if (!looksLikeSqlite(database)) throw new HttpError(400, NOT_A_BACKUP);

  manifest.migrations = await inspectDatabase(database);
  const known = new Set(localMigrations());
  if (manifest.migrations.some((name) => !known.has(name))) throw new HttpError(409, TOO_NEW);

  const uploads: Archive['uploads'] = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !entry.name.startsWith('uploads/')) continue;
    const relative = entry.name.slice('uploads/'.length);
    // Only plain relative paths: nothing may land outside the uploads folder.
    if (!/^[\w.-]+(\/[\w.-]+)*$/.test(relative) || relative.split('/').some((part) => part === '..' || part === '.')) {
      throw new HttpError(400, NOT_A_BACKUP);
    }
    uploads.push({ relative, data: await entry.async('nodebuffer') });
  }
  const secret = (await zip.file(SECRET_FILE)?.async('nodebuffer')) ?? null;
  return { manifest, database, secret, uploads };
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
  const missing = localMigrations().filter((name) => !archive.manifest.migrations.includes(name));
  if (missing.length > 0) {
    const result = spawnSync(process.execPath, [binEntry('prisma'), 'migrate', 'deploy'], {
      cwd: path.join(projectRoot, 'server'),
      env: { ...process.env, CHECKPOINT_DISABLE: '1' },
      encoding: 'utf8',
    });
    if (result.status !== 0) throw new Error(`migrate deploy failed:\n${result.stdout}\n${result.stderr}`);
  }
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
  // Set before the first await, so two restores started together cannot both pass.
  if (restoring) throw new HttpError(409, 'აღდგენა უკვე მიმდინარეობს.');
  restoring = true;
  try {
    const archive = await readArchive(data);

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
      throw new HttpError(503, 'პროგრამა ახლა სხვა სამუშაოს ასრულებს (მაგ. PDF ან მეილი). სცადე აღდგენა რამდენიმე წამში.');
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
            `აღდგენა ვერ მოხერხდა და წინა მდგომარეობის დაბრუნებაც ჩაიშალა. შენი მონაცემები შენახულია ასლში „${safety.name}“: დახურე სხვა პროგრამები, რომლებიც Billio-ს ფაილებს იყენებს, გაუშვი Billio თავიდან და აღადგინე ეს ასლი.`,
          );
        }
        await prisma.$connect();
        throw new HttpError(500, 'აღდგენა ვერ მოხერხდა. მონაცემები დარჩა ისე, როგორც აღდგენამდე იყო.');
      }
      await prisma.$connect();
      throw new HttpError(500, 'აღდგენა ვერ მოხერხდა. სცადე სხვა ასლით.');
    }

    const local = { backupDir: keep?.backupDir ?? '', lastAutoBackupAt: keep?.lastAutoBackupAt ?? null };
    await prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1, ...local }, update: local });
    return { restoredFrom: label, safetyBackup: safety?.name ?? null };
  } finally {
    restoring = false;
  }
}
