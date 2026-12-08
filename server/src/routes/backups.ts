import type { BackupStateDto, OldInstallationSearchDto, RestoreResultDto } from '@billio/shared';
import path from 'node:path';
import express, { Router } from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { contentDisposition } from '../document/invoiceDocument.ts';
import { HttpError, parse } from '../http.ts';
import {
  AUTO_BACKUPS_KEPT,
  autoBackupTick,
  autoBackupWarning,
  backupDir,
  backupFilePath,
  createBackup,
  defaultBackupDir,
  findOldInstallations,
  importOldInstallation,
  listBackups,
  restoreBackup,
} from '../services/backup.ts';

export const backupsRouter = Router();

const MAX_BACKUP_BYTES = 500 * 1024 * 1024;

async function state(): Promise<BackupStateDto> {
  // A damaged database must not hide the backup list: restoring is how the user gets out of it.
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 } }).catch(() => null);
  return {
    dir: await backupDir(),
    defaultDir: defaultBackupDir(),
    lastAutoBackupAt: settings?.lastAutoBackupAt?.toISOString() ?? null,
    autoKept: AUTO_BACKUPS_KEPT,
    autoWarning: autoBackupWarning(),
    files: await listBackups(),
  };
}

backupsRouter.get('/backups', async (_req, res) => {
  res.json(await state());
});

backupsRouter.post('/backups', async (_req, res) => {
  const file = await createBackup('manual');
  res.status(201).json(file);
});

/** Empty means the default folder (<project>/backups). */
backupsRouter.put('/backups/dir', async (req, res) => {
  const { dir } = parse(z.object({ dir: z.string().trim().max(500) }).strict(), req.body);
  if (dir && !path.isAbsolute(dir)) throw new HttpError(400, 'მიუთითე სრული მისამართი, მაგ. D:\\Bilio\\backups', 'dir');
  if (dir) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      throw new HttpError(400, 'ეს საქაღალდე ვერ შეიქმნა', 'dir');
    }
    // A folder that exists but cannot be written to (read-only, no permission) would only show up
    // later, when the automatic backup fails. Test it now.
    const probe = path.join(dir, `.billio-write-test-${process.pid}`);
    try {
      fs.writeFileSync(probe, 'ok');
      fs.rmSync(probe, { force: true });
    } catch {
      throw new HttpError(400, 'ამ საქაღალდეში ჩაწერა არ შეიძლება. აირჩიე სხვა საქაღალდე.', 'dir');
    }
  }
  const value = dir && path.resolve(dir) !== path.resolve(defaultBackupDir()) ? path.resolve(dir) : '';
  await prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1, backupDir: value }, update: { backupDir: value } });
  // If today's automatic backup failed (e.g. the old folder was unreachable), try again in the new one.
  if (autoBackupWarning()) await autoBackupTick();
  res.json(await state());
});

backupsRouter.get('/backups/files/:name', async (req, res) => {
  const file = await backupFilePath(req.params.name);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', contentDisposition(req.params.name, 'attachment'));
  // The folder may sit under a dot-folder (e.g. .cache in tests); the name itself is already checked.
  res.sendFile(file, { dotfiles: 'allow' });
});

backupsRouter.post('/backups/files/:name/restore', async (req, res) => {
  const file = await backupFilePath(req.params.name);
  const body: RestoreResultDto = await restoreBackup(fs.readFileSync(file), req.params.name, res);
  res.json(body);
});

/** Restore from a backup file picked on this computer (sent as the request body). */
backupsRouter.post('/backups/restore', express.raw({ type: () => true, limit: MAX_BACKUP_BYTES }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, 'აირჩიე ასლის ფაილი');
  const name = typeof req.query.name === 'string' ? req.query.name : 'ფაილი';
  const body: RestoreResultDto = await restoreBackup(req.body, name, res);
  res.json(body);
});

/** Older Billio copies (the zip version) found on this computer, newest first. */
backupsRouter.get('/backups/old-installations', async (_req, res) => {
  const body: OldInstallationSearchDto = await findOldInstallations();
  res.json(body);
});

/** Brings everything over from an older Billio's folder, replacing the current data like a restore. */
backupsRouter.post('/backups/import-old', async (req, res) => {
  const { dir } = parse(
    z
      .object({
        dir: z
          .string()
          // Explorer's "Copy as path" adds quotes.
          .transform((value) => value.trim().replace(/^"(.*)"$/, '$1').trim())
          .pipe(z.string().min(1, 'მიუთითე ძველი Billio-ს საქაღალდე').max(500)),
      })
      .strict(),
    req.body,
  );
  if (!path.isAbsolute(dir)) throw new HttpError(400, 'მიუთითე სრული მისამართი, მაგ. C:\\Users\\შენი სახელი\\Desktop\\Billio', 'dir');
  const body: RestoreResultDto = await importOldInstallation(path.resolve(dir), res);
  res.json(body);
});
