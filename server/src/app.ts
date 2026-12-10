import path from 'node:path';
import express from 'express';
import { prisma } from './db.ts';
import { errorHandler, HttpError, notFound } from './http.ts';
import { trackRequests } from './inflight.ts';
import { localOnly } from './localOnly.ts';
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
import { rsRouter } from './routes/rs.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(localOnly);
  // Large enough for an Excel import of 5000 rows or an invoice with 500 long lines.
  app.use(express.json({ limit: '10mb' }));

  // While a backup is being restored the database is closed: ask to try again shortly.
  app.use('/api', (_req, _res, next) => {
    next(isRestoring() ? new HttpError(503, 'მიმდინარეობს აღდგენა ასლიდან. სცადე რამდენიმე წამში.') : undefined);
  });
  // After the gate: a restore waits for the requests counted here (see inflight.ts).
  app.use('/api', trackRequests);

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
  app.use('/api', rsRouter);
  app.use('/api', reportsRouter);
  app.use('/api', backupsRouter);
  app.use('/api', filesRouter);

  app.use('/api', (_req, _res, next) => next(notFound('გვერდი')));

  // The desktop app has no Vite server: the built screens (client/dist) come from here, and every
  // other address gets index.html, so links like /invoices/12/edit open the right page.
  // Caching: files in /assets have their content hash in the name, so they may be kept for good;
  // index.html must be asked for every time, or after an update the window would show the old screens.
  const clientDir = process.env.BILLIO_CLIENT_DIR;
  if (clientDir) {
    const indexFile = path.join(clientDir, 'index.html');
    app.use(
      express.static(clientDir, {
        index: false,
        setHeaders: (res, file) => {
          res.setHeader('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      }),
    );
    // A missing file (an old screen asking for a renamed asset) is a 404, not index.html in disguise.
    app.get(/^\/assets\/|\.[a-z0-9]{2,5}$/i, (_req, _res, next) => next(new HttpError(404, 'ფაილი ვერ მოიძებნა')));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexFile);
    });
  }
  app.use(errorHandler);
  return app;
}
