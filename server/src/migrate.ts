// Brings a database up to date with server/prisma/migrations, from inside the app.
// The desktop version has no Prisma command line, and a restore needs the same step, so the app does
// what `prisma migrate deploy` does, in the same way: each migration once, in order, recorded in
// _prisma_migrations with the same checksum (SHA-256 of migration.sql) and the same columns. Either
// tool therefore sees the other's work as applied.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { projectRoot } from './paths.ts';

/** BILLIO_MIGRATIONS_DIR in the desktop app (files shipped beside it), else the project's own. */
export function migrationsDir(): string {
  return process.env.BILLIO_MIGRATIONS_DIR ?? path.join(projectRoot, 'server', 'prisma', 'migrations');
}

export function localMigrations(dir = migrationsDir()): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(dir, entry.name, 'migration.sql')))
    .map((entry) => entry.name)
    .sort();
}

const MIGRATIONS_TABLE = `CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id"                    TEXT PRIMARY KEY NOT NULL,
    "checksum"              TEXT NOT NULL,
    "finished_at"           DATETIME,
    "migration_name"        TEXT NOT NULL,
    "logs"                  TEXT,
    "rolled_back_at"        DATETIME,
    "started_at"            DATETIME NOT NULL DEFAULT current_timestamp,
    "applied_steps_count"   INTEGER UNSIGNED NOT NULL DEFAULT 0
)`;

/** The statements of a migration file: comments dropped, split at the semicolons ending a line. */
export function statements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

/**
 * Applies the migrations the database at `databaseFile` has not had yet. Returns their names.
 * Uses its own single-connection client: PRAGMA foreign_keys (used by table rebuilds) is set per
 * connection, so every statement must run on the same one.
 */
export async function migrateDatabase(databaseFile: string, dir = migrationsDir()): Promise<string[]> {
  const client = new PrismaClient({ datasourceUrl: `file:${databaseFile.replace(/\\/g, '/')}?connection_limit=1` });
  try {
    await client.$executeRawUnsafe(MIGRATIONS_TABLE);
    const done = new Set(
      (
        await client.$queryRawUnsafe<{ migration_name: string }[]>(
          'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
        )
      ).map((row) => row.migration_name),
    );
    const applied: string[] = [];
    for (const name of localMigrations(dir)) {
      if (done.has(name)) continue;
      const sql = fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const id = crypto.randomUUID();
      await client.$executeRawUnsafe(
        'INSERT INTO _prisma_migrations (id, checksum, migration_name, started_at, applied_steps_count) VALUES (?, ?, ?, ?, 0)',
        id,
        checksum,
        name,
        Date.now(),
      );
      try {
        for (const statement of statements(sql)) await client.$executeRawUnsafe(statement);
      } catch (error) {
        await client.$executeRawUnsafe('UPDATE _prisma_migrations SET logs = ? WHERE id = ?', String(error), id).catch(() => {});
        throw new Error(`Migration ${name} failed: ${String(error)}`);
      }
      await client.$executeRawUnsafe('UPDATE _prisma_migrations SET finished_at = ?, applied_steps_count = 1 WHERE id = ?', Date.now(), id);
      applied.push(name);
    }
    return applied;
  } finally {
    await client.$disconnect();
  }
}
