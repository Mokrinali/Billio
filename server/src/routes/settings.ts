import type { AppSettingsDto } from '@billio/shared';
import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../http.ts';
import { autoBackupWarning } from '../services/backup.ts';
import { getActiveCompanyId, getCompanyOr404, setActiveCompanyId } from '../services/companies.ts';

export const settingsRouter = Router();

settingsRouter.get('/settings', async (_req, res) => {
  // The backup warning rides along, so every page can show it without an extra request.
  const body: AppSettingsDto = { activeCompanyId: await getActiveCompanyId(), backupWarning: autoBackupWarning() };
  res.json(body);
});

settingsRouter.put('/settings/active-company', async (req, res) => {
  const { companyId } = parse(z.object({ companyId: z.number().int().positive() }).strict(), req.body);
  await getCompanyOr404(companyId);
  await setActiveCompanyId(companyId);
  const body: AppSettingsDto = { activeCompanyId: companyId, backupWarning: autoBackupWarning() };
  res.json(body);
});
