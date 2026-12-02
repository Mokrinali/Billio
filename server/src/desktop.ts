// Entry point for the desktop app (desktop/main.mjs). Electron sets the paths in the environment
// (data folder, database, built screens, migrations, fonts) before loading this file, because the
// database client reads DATABASE_URL when it is created.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.ts';
import { migrateDatabase } from './migrate.ts';
import { startAutoBackups } from './services/backup.ts';

export { setPdfRenderer } from './document/pdf.ts';

function databaseFile(): string {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.startsWith('file:')) throw new Error('DATABASE_URL must point to a SQLite file');
  return url.slice('file:'.length).split('?')[0]!;
}

function listen(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createApp().listen(port, '127.0.0.1', (error?: Error) => (error ? reject(error) : resolve(server)));
  });
}

/**
 * Brings the database up to date and starts the app on this computer only. Tries the usual port
 * first (so the address, and anything the browser keeps for it, stays the same), else any free one.
 */
export async function startServer(preferredPort: number): Promise<{ port: number; close: () => Promise<void> }> {
  await migrateDatabase(databaseFile());
  const server = await listen(preferredPort).catch(() => listen(0));
  startAutoBackups();
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
