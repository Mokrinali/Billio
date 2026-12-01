import express from 'express';
import { prisma } from './db.ts';

const app = express();
app.use(express.json());

app.get('/api/health', async (_req, res) => {
  await prisma.$queryRaw`SELECT 1`;
  res.json({ ok: true });
});

// Listens on this computer only. Opening it to the local network is a deliberate later step.
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3001);

app.listen(port, host, () => {
  console.log(`Billio API listening on http://${host}:${port}`);
});
