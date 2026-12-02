import { createApp } from './app.ts';
import { startAutoBackups } from './services/backup.ts';

// Listens on this computer only. Opening it to the local network is a deliberate later step.
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3001);

createApp().listen(port, host, () => {
  console.log(`Billio API listening on http://${host}:${port}`);
  // One automatic backup a day.
  startAutoBackups();
});
