import { changesToShow, compareVersions, type AppSettingsDto, type WhatsNewDto } from '@billio/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { parse } from '../http.ts';
import { autoBackupWarning } from '../services/backup.ts';
import { getActiveCompanyId, getCompanyOr404, setActiveCompanyId } from '../services/companies.ts';

export const settingsRouter = Router();

settingsRouter.get('/settings', async (_req, res) => {
  // The backup warning rides along, so every page can show it without an extra request.
  const body: AppSettingsDto = { activeCompanyId: await getActiveCompanyId(), backupWarning: autoBackupWarning() };
  res.json(body);
});

const versionSchema = z.string().regex(/^\d+\.\d+\.\d+$/, 'არასწორი ვერსია');

async function saveSeenVersion(version: string): Promise<void> {
  await prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1, seenVersion: version }, update: { seenVersion: version } });
}

// "What's new" after an update. The page sends the version it runs; the server knows what was seen.
settingsRouter.get('/whats-new', async (req, res) => {
  const version = parse(versionSchema, req.query.version);
  const seen = (await prisma.appSettings.findUnique({ where: { id: 1 } }))?.seenVersion ?? '';
  const hasData = (await prisma.company.count()) > 0;
  // A fresh install has nothing new to tell: remember this version so the first update is shown.
  if (seen === '' && !hasData) await saveSeenVersion(version);
  const body: WhatsNewDto = { version, entries: changesToShow(seen, version, hasData) };
  res.json(body);
});

settingsRouter.put('/whats-new/seen', async (req, res) => {
  const { version } = parse(z.object({ version: versionSchema }).strict(), req.body);
  const seen = (await prisma.appSettings.findUnique({ where: { id: 1 } }))?.seenVersion ?? '';
  // Never back: an older copy of the app opened later must not show the newer notes again.
  if (seen === '' || compareVersions(version, seen) > 0) await saveSeenVersion(version);
  res.status(204).end();
});

settingsRouter.put('/settings/active-company', async (req, res) => {
  const { companyId } = parse(z.object({ companyId: z.number().int().positive() }).strict(), req.body);
  await getCompanyOr404(companyId);
  await setActiveCompanyId(companyId);
  const body: AppSettingsDto = { activeCompanyId: companyId, backupWarning: autoBackupWarning() };
  res.json(body);
});
