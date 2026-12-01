import { PrismaClient } from '@prisma/client';

// DATABASE_URL is provided by scripts/env.mjs and points to <project folder>/data/billio.db.
export const prisma = new PrismaClient();
