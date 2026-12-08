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

/**
 * The statements of a migration file, split at semicolons the way SQLite reads them: a ";" inside a
 * quoted string or identifier, or inside a comment, does not end a statement; neither do the ";"
 * between BEGIN and END of a CREATE TRIGGER. Comments are dropped.
 */
export function statements(sql: string): string[] {
  const result: string[] = [];
  let current = '';
  let i = 0;
  const flush = () => {
    const statement = current.trim();
    if (statement) result.push(statement);
    current = '';
  };
  const inTrigger = () => /^\s*CREATE\s+(TEMP(ORARY)?\s+)?TRIGGER\b/i.test(current) && !/\bEND\s*$/i.test(current.trimEnd());
  while (i < sql.length) {
    const char = sql[i]!;
    const next = sql[i + 1];
    if (char === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i++; // line comment
      continue;
    }
    if (char === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2; // block comment
      continue;
    }
    if (char === "'" || char === '"' || char === '`' || char === '[') {
      const close = char === '[' ? ']' : char;
      let j = i + 1;
      for (; j < sql.length; j++) {
        if (sql[j] === close) {
          if (close !== ']' && sql[j + 1] === close) j++; // doubled quote inside a string
          else break;
        }
      }
      current += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (char === ';' && !inTrigger()) {
      flush();
      i++;
      continue;
    }
    current += char;
    i++;
  }
  flush();
  return result;
}

/**
 * Applies the migrations the database at `databaseFile` has not had yet. Returns their names.
 * Uses its own single-connection client: PRAGMA foreign_keys (used by table rebuilds) is set per
 * connection, so every statement must run on the same one.
 */
export async function migrateDatabase(databaseFile: string, dir = migrationsDir()): Promise<string[]> {
  // Statements run one by one (SQLite cannot rebuild tables with foreign keys off inside one
  // transaction), so a crash or error midway would leave a half-rebuilt table and the app could not
  // start again. A copy is taken first and put back if anything fails.
  const pending = await pendingMigrations(databaseFile, dir);
  if (pending.length === 0) return [];
  const copy = `${databaseFile}.before-migrate`;
  const hadDatabase = fs.existsSync(databaseFile);
  if (hadDatabase) fs.copyFileSync(databaseFile, copy);
  try {
    const applied = await applyMigrations(databaseFile, dir);
    fs.rmSync(copy, { force: true });
    return applied;
  } catch (error) {
    for (const suffix of ['-journal', '-wal', '-shm']) fs.rmSync(databaseFile + suffix, { force: true });
    if (hadDatabase) fs.copyFileSync(copy, databaseFile);
    else fs.rmSync(databaseFile, { force: true });
    fs.rmSync(copy, { force: true });
    throw error;
  }
}

/**
 * Migrations applied to the database that this version of Billio does not have: the database was
 * made by a newer Billio (an older installer was run again). This version must not work on it.
 */
export async function unknownMigrations(databaseFile: string, dir = migrationsDir()): Promise<string[]> {
  if (!fs.existsSync(databaseFile)) return [];
  const client = new PrismaClient({ datasourceUrl: `file:${databaseFile.replace(/\\/g, '/')}?connection_limit=1` });
  try {
    const table = await client.$queryRawUnsafe<unknown[]>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_prisma_migrations'");
    if (table.length === 0) return [];
    const known = new Set(localMigrations(dir));
    const applied = await client.$queryRawUnsafe<{ migration_name: string }[]>(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    );
    return applied.map((row) => row.migration_name).filter((name) => !known.has(name));
  } finally {
    await client.$disconnect();
  }
}

/** Names of the migrations the database at `databaseFile` has not had yet (all of them for a new file). */
async function pendingMigrations(databaseFile: string, dir: string): Promise<string[]> {
  if (!fs.existsSync(databaseFile)) return localMigrations(dir);
  const client = new PrismaClient({ datasourceUrl: `file:${databaseFile.replace(/\\/g, '/')}?connection_limit=1` });
  try {
    const table = await client.$queryRawUnsafe<unknown[]>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_prisma_migrations'");
    if (table.length === 0) return localMigrations(dir);
    const done = new Set(
      (
        await client.$queryRawUnsafe<{ migration_name: string }[]>(
          'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
        )
      ).map((row) => row.migration_name),
    );
    return localMigrations(dir).filter((name) => !done.has(name));
  } finally {
    await client.$disconnect();
  }
}

async function applyMigrations(databaseFile: string, dir: string): Promise<string[]> {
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
