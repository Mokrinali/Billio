import express from 'express';
import { prisma } from './db.ts';
import { errorHandler, HttpError, notFound } from './http.ts';
import { isRestoring } from './services/backup.ts';
import { bankAccountsRouter } from './routes/bankAccounts.ts';
import { companiesRouter } from './routes/companies.ts';
import { customersRouter } from './routes/customers.ts';
import { documentsRouter } from './routes/documents.ts';
import { emailRouter } from './routes/email.ts';
import { filesRouter } from './routes/files.ts';
import { actsRouter } from './routes/acts.ts';
import { backupsRouter } from './routes/backups.ts';
import { reportsRouter } from './routes/reports.ts';
import { invoiceArchiveRouter } from './routes/invoiceArchive.ts';
import { quotesRouter } from './routes/quotes.ts';
import { invoicesRouter } from './routes/invoices.ts';
import { productsRouter } from './routes/products.ts';
import { termTemplatesRouter } from './routes/termTemplates.ts';
import { settingsRouter } from './routes/settings.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  // While a backup is being restored the database is closed: ask to try again shortly.
  app.use('/api', (_req, _res, next) => {
    next(isRestoring() ? new HttpError(503, 'მიმდინარეობს აღდგენა ასლიდან. სცადე რამდენიმე წამში.') : undefined);
  });

  app.get('/api/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true });
  });

  app.use('/api', settingsRouter);
  app.use('/api', companiesRouter);
  app.use('/api', bankAccountsRouter);
  app.use('/api', customersRouter);
  app.use('/api', productsRouter);
  app.use('/api', termTemplatesRouter);
  app.use('/api', invoicesRouter);
  app.use('/api', invoiceArchiveRouter);
  app.use('/api', quotesRouter);
  app.use('/api', actsRouter);
  app.use('/api', documentsRouter);
  app.use('/api', emailRouter);
  app.use('/api', reportsRouter);
  app.use('/api', backupsRouter);
  app.use('/api', filesRouter);

  app.use('/api', (_req, _res, next) => next(notFound('გვერდი')));
  app.use(errorHandler);
  return app;
}
