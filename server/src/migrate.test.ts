import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { binEntry } from '../../scripts/env.mjs';
import { localMigrations, migrateDatabase, migrationsDir, statements, unknownMigrations } from './migrate.ts';
import { dataDir, projectRoot } from './paths.ts';

const work = path.join(dataDir(), 'migrate-test');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

async function query<T>(file: string, sql: string): Promise<T[]> {
  const client = new PrismaClient({ datasourceUrl: `file:${file.replace(/\\/g, '/')}` });
  try {
    return await client.$queryRawUnsafe<T[]>(sql);
  } finally {
    await client.$disconnect();
  }
}
const schema = (file: string) =>
  query<{ name: string; sql: string }>(file, "SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name != '_prisma_migrations' ORDER BY name");

describe('migrations applied by the app itself (desktop version, restore)', () => {
  it('splits a migration into its statements', () => {
    expect(statements('-- comment\nPRAGMA foreign_keys=OFF;\nCREATE TABLE "a" (\n  "x" TEXT\n);\nDROP TABLE "b";\n')).toEqual([
      'PRAGMA foreign_keys=OFF',
      'CREATE TABLE "a" (\n  "x" TEXT\n)',
      'DROP TABLE "b"',
    ]);
  });

  it('does not split inside strings, comments or a trigger body', () => {
    const sql = [
      "INSERT INTO \"t\" (\"x\") VALUES ('a;\nb -- not a comment', 'it''s; fine');",
      '/* block; comment */ UPDATE "t" SET "x" = \'y\';',
      'CREATE TRIGGER "tr" AFTER INSERT ON "t" BEGIN\n  UPDATE "t" SET "x" = 1;\n  DELETE FROM "u";\nEND;',
      'DROP TABLE "z";',
    ].join('\n');
    const result = statements(sql);
    expect(result).toHaveLength(4);
    expect(result[0]).toBe("INSERT INTO \"t\" (\"x\") VALUES ('a;\nb -- not a comment', 'it''s; fine')");
    expect(result[1]).toBe('UPDATE "t" SET "x" = \'y\'');
    expect(result[2]).toMatch(/^CREATE TRIGGER[\s\S]*DELETE FROM "u";\nEND$/);
    expect(result[3]).toBe('DROP TABLE "z"');
  });

  it('notices a database made by a newer Billio (an older installer run again)', async () => {
    const file = path.join(work, 'newer.db');
    expect(await unknownMigrations(file)).toEqual([]); // no database yet
    const newer = path.join(work, 'newer-migrations');
    fs.cpSync(migrationsDir(), newer, { recursive: true });
    fs.mkdirSync(path.join(newer, '29990101000000_future'));
    fs.writeFileSync(path.join(newer, '29990101000000_future', 'migration.sql'), 'CREATE TABLE "Future" ("id" INTEGER NOT NULL PRIMARY KEY);\n');
    await migrateDatabase(file, newer);
    expect(await unknownMigrations(file)).toEqual(['29990101000000_future']);
    expect(await unknownMigrations(file, newer)).toEqual([]);
  });

  it('puts the database back as it was when a migration fails halfway', async () => {
    const file = path.join(work, 'failing.db');
    expect(await migrateDatabase(file)).toEqual(localMigrations());
    const before = fs.readFileSync(file);
    // A later migration that rebuilds a table and then fails.
    const broken = path.join(work, 'broken');
    fs.cpSync(migrationsDir(), broken, { recursive: true });
    fs.mkdirSync(path.join(broken, '29990101000000_broken'));
    fs.writeFileSync(
      path.join(broken, '29990101000000_broken', 'migration.sql'),
      'CREATE TABLE "new_Product" ("id" INTEGER NOT NULL PRIMARY KEY);\nDROP TABLE "Product";\nINSERT INTO "missing_table" VALUES (1);\n',
    );
    await expect(migrateDatabase(file, broken)).rejects.toThrow(/29990101000000_broken/);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(fs.existsSync(`${file}.before-migrate`)).toBe(false);
    // The app starts again: nothing left to do with the real migrations, and the tables are intact.
    expect(await migrateDatabase(file)).toEqual([]);
    expect((await schema(file)).some((row) => row.name === 'Product')).toBe(true);
    expect((await schema(file)).some((row) => row.name === 'new_Product')).toBe(false);
  });

  it('builds the same database as prisma migrate deploy, recorded the same way', async () => {
    const ours = path.join(work, 'ours.db');
    const theirs = path.join(work, 'theirs.db');
    expect(await migrateDatabase(ours)).toEqual(localMigrations());

    const deploy = spawnSync(process.execPath, [binEntry('prisma'), 'migrate', 'deploy'], {
      cwd: path.join(projectRoot, 'server'),
      env: { ...process.env, DATABASE_URL: `file:${theirs.replace(/\\/g, '/')}` },
      encoding: 'utf8',
    });
    expect(deploy.status, deploy.stderr).toBe(0);
    expect(await schema(ours)).toEqual(await schema(theirs));

    const rows = await query<{ migration_name: string; checksum: string }>(ours, 'SELECT migration_name, checksum FROM _prisma_migrations ORDER BY migration_name');
    for (const row of rows) {
      const sql = fs.readFileSync(path.join(migrationsDir(), row.migration_name, 'migration.sql'));
      expect(row.checksum).toBe(crypto.createHash('sha256').update(sql).digest('hex'));
    }
    // Prisma accepts what the app applied: nothing left to do, no checksum complaint.
    const status = spawnSync(process.execPath, [binEntry('prisma'), 'migrate', 'deploy'], {
      cwd: path.join(projectRoot, 'server'),
      env: { ...process.env, DATABASE_URL: `file:${ours.replace(/\\/g, '/')}` },
      encoding: 'utf8',
    });
    expect(status.status, status.stderr).toBe(0);
    expect(status.stdout).toMatch(/No pending migrations/);
  });

  it('does nothing on an up-to-date database, and finishes one left behind', async () => {
    const file = path.join(work, 'old.db');
    const first = localMigrations()[0]!;
    // Only the first migration, as an old backup would have.
    const onlyFirst = path.join(work, 'only-first');
    fs.mkdirSync(path.join(onlyFirst, first), { recursive: true });
    fs.copyFileSync(path.join(migrationsDir(), first, 'migration.sql'), path.join(onlyFirst, first, 'migration.sql'));
    expect(await migrateDatabase(file, onlyFirst)).toEqual([first]);

    expect(await migrateDatabase(file)).toEqual(localMigrations().slice(1));
    expect(await migrateDatabase(file)).toEqual([]);
  });
});
