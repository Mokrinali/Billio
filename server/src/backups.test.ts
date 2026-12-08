import fs from 'node:fs';
import path from 'node:path';
import { toIsoDate, type OldInstallationSearchDto, type BackupFileDto, type BackupStateDto, type CompanyDto, type CustomerDto, type InvoiceDto, type InvoiceListItem, type RestoreResultDto } from '@billio/shared';
import { PrismaClient } from '@prisma/client';
import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from './db.ts';
import { dataDir, uploadsDir } from './paths.ts';
import { AUTO_BACKUPS_KEPT, defaultBackupDir, runAutoBackupIfDue } from './services/backup.ts';
import { decryptSecret, resetSecretCache } from './services/secret.ts';
import { useTestApi } from './test/helpers.ts';

const { call, state } = useTestApi();
const today = toIsoDate(new Date());
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

let companyId: number;
let customer: CustomerDto;

beforeAll(async () => {
  fs.rmSync(defaultBackupDir(), { recursive: true, force: true });
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'შპს გრავიტა' })).body.id;
  customer = (await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'შპს ალფა', taxId: '405006461' })).body;
});

/** A fresh backup whose database was changed by `edit`, zipped again. */
async function editBackupDatabase(edit: (client: PrismaClient) => Promise<void>): Promise<Uint8Array> {
  const backup = (await call<BackupFileDto>('POST', '/backups')).body;
  const zip = await JSZip.loadAsync(fs.readFileSync(path.join(defaultBackupDir(), backup.name)));
  const file = path.join(dataDir(), `edit-${Date.now()}.db`);
  fs.writeFileSync(file, await zip.file('billio.db')!.async('nodebuffer'));
  const client = new PrismaClient({ datasourceUrl: `file:${file.replace(/\\/g, '/')}` });
  try {
    await edit(client);
  } finally {
    await client.$disconnect();
  }
  zip.file('billio.db', fs.readFileSync(file));
  fs.rmSync(file, { force: true });
  return zip.generateAsync({ type: 'uint8array' });
}

async function createInvoice() {
  const response = await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, {
    status: 'SENT',
    number: null,
    date: today,
    dueDate: null,
    customerId: customer.id,
    bankAccountId: null,
    currency: 'GEL',
    vatMode: 'NONE',
    language: 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: '',
    deliveryTerms: '',
    note: '',
    items: [{ productId: null, name: 'მომსახურება', unit: '', quantity: 1000, unitPrice: 10000, discountType: null, discountValue: 0 }],
  });
  expect(response.status).toBe(201);
  return response.body;
}

const invoiceNumbers = async () => (await call<InvoiceListItem[]>('GET', `/companies/${companyId}/invoices`)).body.map((item) => item.number).sort();

describe('backup and restore (the block check)', () => {
  it('create a backup, delete an invoice, restore: the invoice is back', async () => {
    const kept = await createInvoice();
    const other = await createInvoice();
    const logo = await call<CompanyDto>('PUT', `/companies/${companyId}/images/logo`, PNG);
    const logoFile = path.join(uploadsDir(), logo.body.logoUrl!.replace('/api/files/', ''));
    expect(fs.existsSync(logoFile)).toBe(true);

    const created = await call<BackupFileDto>('POST', '/backups');
    expect(created.status).toBe(201);
    expect(created.body.name).toMatch(/^Billio-manual-\d{4}-\d{2}-\d{2}_\d{6}\.zip$/);
    expect(fs.existsSync(path.join(defaultBackupDir(), created.body.name))).toBe(true);

    // The file holds the database, the images and a description.
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(defaultBackupDir(), created.body.name)));
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(['manifest.json', 'billio.db', `uploads/${logo.body.logoUrl!.replace('/api/files/', '')}`]));

    // Damage: delete an invoice, add another, remove the logo.
    await call('DELETE', `/invoices/${other.id}`);
    const later = await createInvoice();
    await call('DELETE', `/companies/${companyId}/images/logo`);
    expect(fs.existsSync(logoFile)).toBe(false);
    expect(await invoiceNumbers()).toEqual([kept.number, later.number].sort());

    const restored = await call<RestoreResultDto>('POST', `/backups/files/${created.body.name}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.safetyBackup).toMatch(/^Billio-before-restore-/);

    expect(await invoiceNumbers()).toEqual([kept.number, other.number].sort());
    expect(fs.existsSync(logoFile)).toBe(true);
    const company = (await call<CompanyDto>('GET', `/companies/${companyId}`)).body;
    expect(company.logoUrl).toBe(logo.body.logoUrl);

    // The state just before the restore was saved too, and can be brought back.
    const undo = await call('POST', `/backups/files/${restored.body.safetyBackup}/restore`);
    expect(undo.status).toBe(200);
    expect(await invoiceNumbers()).toEqual([kept.number, later.number].sort());
  });

  it('restores from a file picked on the computer', async () => {
    const before = await invoiceNumbers();
    const backup = (await call<BackupFileDto>('POST', '/backups')).body;
    const data = fs.readFileSync(path.join(defaultBackupDir(), backup.name));
    await createInvoice();
    expect(await invoiceNumbers()).toHaveLength(before.length + 1);

    const response = await fetch(`${state.base}/backups/restore?name=${encodeURIComponent(backup.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: data,
    });
    expect(response.status).toBe(200);
    expect(await invoiceNumbers()).toEqual(before);
  });

  it('refuses a file that is not a Billio backup, and changes nothing', async () => {
    const before = await invoiceNumbers();
    const notZip = await call<{ error: string }>('POST', '/backups/restore', new TextEncoder().encode('hello'));
    expect(notZip.status).toBe(400);
    expect(notZip.body.error).toContain('Billio-ს ასლი არ არის');

    const foreign = new JSZip();
    foreign.file('readme.txt', 'x');
    const foreignZip = await call('POST', '/backups/restore', await foreign.generateAsync({ type: 'uint8array' }));
    expect(foreignZip.status).toBe(400);

    const damaged = new JSZip();
    damaged.file('manifest.json', JSON.stringify({ app: 'billio', format: 1, kind: 'manual', createdAt: '', migrations: [] }));
    damaged.file('billio.db', 'SQLite format 3\0 but not really');
    expect((await call('POST', '/backups/restore', await damaged.generateAsync({ type: 'uint8array' }))).status).toBe(400);

    // A real backup whose database has a migration this version does not know. The manifest is
    // left as it was: the database itself decides.
    const newer = await editBackupDatabase(async (client) => {
      await client.$executeRawUnsafe(
        "INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count) VALUES ('future', 'x', '29990101000000_future', CURRENT_TIMESTAMP, 1)",
      );
    });
    const newerResponse = await call<{ error: string }>('POST', '/backups/restore', newer);
    expect(newerResponse.status).toBe(409);
    expect(newerResponse.body.error).toContain('უფრო ახალი ვერსიით');

    expect(await invoiceNumbers()).toEqual(before);
  });

  it('refuses a backup whose database is damaged inside, and the app keeps working', async () => {
    const before = await invoiceNumbers();
    const backup = (await call<BackupFileDto>('POST', '/backups')).body;
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(defaultBackupDir(), backup.name)));
    const database = await zip.file('billio.db')!.async('nodebuffer');
    // The header page stays valid, everything after it is zeroed: it passes a header check only.
    const pageSize = database.readUInt16BE(16);
    database.fill(0, pageSize);
    zip.file('billio.db', database);
    const response = await call<{ error: string }>('POST', '/backups/restore', await zip.generateAsync({ type: 'uint8array' }));
    expect(response.status).toBe(400);
    expect(response.body.error).toContain('Billio-ს ასლი არ არის');
    expect(await invoiceNumbers()).toEqual(before);
    expect((await call('GET', '/backups')).status).toBe(200);
  });

  it('refuses a backup whose database lacks Billio tables', async () => {
    const broken = await editBackupDatabase(async (client) => {
      await client.$executeRawUnsafe('DROP TABLE "InvoiceItem"');
      await client.$executeRawUnsafe('DROP TABLE "Invoice"');
    });
    expect((await call('POST', '/backups/restore', broken)).status).toBe(400);
  });

  it('a path that tries to leave the uploads folder lands nowhere outside it', async () => {
    const backup = (await call<BackupFileDto>('POST', '/backups')).body;
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(defaultBackupDir(), backup.name)));
    zip.file('uploads/../../evil.txt', 'x');
    zip.file('uploads/company-1/../../../evil2.txt', 'x');
    const response = await call('POST', '/backups/restore', await zip.generateAsync({ type: 'uint8array' }));
    expect([200, 400]).toContain(response.status);
    const dataRoot = path.dirname(uploadsDir());
    for (const dir of [dataRoot, path.dirname(dataRoot), uploadsDir()]) {
      expect(fs.existsSync(path.join(dir, 'evil.txt'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'evil2.txt'))).toBe(false);
    }
  });

  it('only known file names can be downloaded or restored', async () => {
    expect((await call('GET', '/backups/files/..%2F..%2Fdata%2Fbillio.db')).status).toBe(404);
    expect((await call('POST', '/backups/files/Billio-manual-2020-01-01_000000.zip/restore')).status).toBe(404);
    const backup = (await call<BackupFileDto>('POST', '/backups')).body;
    const download = await fetch(`${state.base}/backups/files/${backup.name}`);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toContain(backup.name);
  });
});

describe('bringing data over from an older Billio (zip version)', () => {

  /** An old Billio folder: Billio.cmd, data\billio.db (made one version older), data\uploads, data\secret.key. */
  async function makeOldBillio(name: string): Promise<{ dir: string; numbers: string[]; logo: string }> {
    const logo = (await call<CompanyDto>('PUT', `/companies/${companyId}/images/logo`, PNG)).body.logoUrl!.replace('/api/files/', '');
    await createInvoice();
    const numbers = await invoiceNumbers();
    const database = await editBackupDatabase(async (client) => {
      // As Billio 1.1.1 left it: before the bank payment link existed.
      await client.$executeRawUnsafe('ALTER TABLE "BankAccount" DROP COLUMN "paymentLink"');
      await client.$executeRawUnsafe(`DELETE FROM _prisma_migrations WHERE migration_name = '20261208120000_bank_payment_link'`);
    });
    const zip = await JSZip.loadAsync(database);
    const dir = path.join(path.dirname(dataDir()), 'old-search', name, 'Billio');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'data', 'uploads'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Billio.cmd'), '@echo off');
    fs.writeFileSync(path.join(dir, 'data', 'billio.db'), await zip.file('billio.db')!.async('nodebuffer'));
    for (const entry of Object.values(zip.files)) {
      if (entry.dir || !entry.name.startsWith('uploads/')) continue;
      const target = path.join(dir, 'data', ...entry.name.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, await entry.async('nodebuffer'));
    }
    // Someone's copy of a logo, not a file Billio made: it must not stop the import.
    fs.writeFileSync(path.join(dir, 'data', 'uploads', path.dirname(logo), 'logo - Copy.png'), PNG);
    // The old copy's mail key: the one its saved mail password was encrypted with.
    fs.copyFileSync(path.join(dataDir(), 'secret.key'), path.join(dir, 'data', 'secret.key'));
    return { dir, numbers, logo };
  }

  it('finds the old folder, brings everything over and updates its database; the old folder is untouched', async () => {
    await call('PATCH', `/companies/${companyId}`, { smtpHost: 'smtp.example.ge', smtpPort: 587, smtpUser: 'a@b.ge', smtpPassword: 'ძველი პაროლი' });
    const old = await makeOldBillio('found');
    // This computer has a key of its own, as a new install would.
    fs.writeFileSync(path.join(dataDir(), 'secret.key'), 'cd'.repeat(32));
    resetSecretCache();
    const oldDb = fs.readFileSync(path.join(old.dir, 'data', 'billio.db'));
    process.env.BILLIO_OLD_SEARCH_ROOTS = path.join(path.dirname(dataDir()), 'old-search');
    try {
      const found = await call<OldInstallationSearchDto>('GET', '/backups/old-installations');
      expect(found.status).toBe(200);
      expect(found.body.incomplete).toBe(false);
      expect(found.body.found.map((item) => item.dir)).toContain(old.dir);
      expect(found.body.found[0]!.modifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    } finally {
      delete process.env.BILLIO_OLD_SEARCH_ROOTS;
    }

    // Changes made here after the old copy: they are replaced by the old data.
    await createInvoice();
    await call('DELETE', `/companies/${companyId}/images/logo`);
    expect(await invoiceNumbers()).not.toEqual(old.numbers);

    const imported = await call<RestoreResultDto>('POST', '/backups/import-old', { dir: old.dir });
    expect(imported.status).toBe(200);
    expect(imported.body.restoredFrom).toBe(old.dir);
    expect(imported.body.safetyBackup).toMatch(/^Billio-before-restore-/);
    expect(await invoiceNumbers()).toEqual(old.numbers);
    expect(fs.existsSync(path.join(uploadsDir(), old.logo))).toBe(true);
    // The older database got the newer column: bank accounts work with the payment link.
    const accounts = await call<{ paymentLink: string }[]>('GET', `/companies/${companyId}/bank-accounts`);
    expect(accounts.status).toBe(200);
    expect(accounts.body.every((account) => account.paymentLink === '')).toBe(true);
    // The mail key came along, so the old copy's saved mail password is readable here; the stray file did not.
    const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    expect(decryptSecret(company.smtpPasswordEnc)).toBe('ძველი პაროლი');
    expect(fs.existsSync(path.join(uploadsDir(), path.dirname(old.logo), 'logo - Copy.png'))).toBe(false);
    expect(fs.readFileSync(path.join(old.dir, 'data', 'billio.db')).equals(oldDb)).toBe(true);

    // The data folder itself may be chosen too.
    expect((await call('POST', '/backups/import-old', { dir: path.join(old.dir, 'data') })).status).toBe(200);
  });

  it('a journal left next to the old database (an interrupted save) does not block the import', async () => {
    const old = await makeOldBillio('journal');
    // Not a valid journal: SQLite ignores it, as it does one already finished.
    fs.writeFileSync(path.join(old.dir, 'data', 'billio.db-journal'), 'left over from a cut-off save');
    const imported = await call('POST', '/backups/import-old', { dir: old.dir });
    expect(imported.status).toBe(200);
    expect(await invoiceNumbers()).toEqual(old.numbers);
    // The old folder is never written to: its journal is still as it was.
    expect(fs.readFileSync(path.join(old.dir, 'data', 'billio.db-journal'), 'utf8')).toBe('left over from a cut-off save');
  });

  it('refuses a folder without Billio data, a fake database and a relative path, and changes nothing', async () => {
    const before = await invoiceNumbers();
    const empty = path.join(path.dirname(dataDir()), 'old-search', 'empty');
    fs.mkdirSync(empty, { recursive: true });
    const none = await call<{ error: string }>('POST', '/backups/import-old', { dir: empty });
    expect(none.status).toBe(400);
    expect(none.body.error).toContain('ვერ მოიძებნა');

    // A file that is not a database, named like one.
    const fake = path.join(path.dirname(dataDir()), 'old-search', 'fake');
    fs.mkdirSync(path.join(fake, 'data'), { recursive: true });
    fs.writeFileSync(path.join(fake, 'data', 'billio.db'), 'not a database');
    expect((await call('POST', '/backups/import-old', { dir: fake })).status).toBe(400);

    expect((await call('POST', '/backups/import-old', { dir: 'Billio' })).status).toBe(400);
    expect(await invoiceNumbers()).toEqual(before);
  });
});

describe('backup folder', () => {
  it('defaults to the project backups folder and can be changed; the choice survives a restore', async () => {
    const initial = (await call<BackupStateDto>('GET', '/backups')).body;
    expect(initial.dir).toBe(defaultBackupDir());
    const backup = (await call<BackupFileDto>('POST', '/backups')).body;

    const other = path.join(path.dirname(defaultBackupDir()), 'other-backups');
    fs.rmSync(other, { recursive: true, force: true });
    const changed = await call<BackupStateDto>('PUT', '/backups/dir', { dir: other });
    expect(changed.status).toBe(200);
    expect(changed.body.dir).toBe(other);
    expect(changed.body.files).toEqual([]);
    expect((await call('PUT', '/backups/dir', { dir: 'relative\\folder' })).status).toBe(400);

    // Restore the backup (copied into the new folder): the folder setting stays.
    fs.copyFileSync(path.join(defaultBackupDir(), backup.name), path.join(other, backup.name));
    expect((await call('POST', `/backups/files/${backup.name}/restore`)).status).toBe(200);
    expect((await call<BackupStateDto>('GET', '/backups')).body.dir).toBe(other);

    const reset = await call<BackupStateDto>('PUT', '/backups/dir', { dir: '' });
    expect(reset.body.dir).toBe(defaultBackupDir());
  });
});

describe('automatic backups', () => {
  it('one a day, keeping the newest 14 automatic ones and every manual one', async () => {
    const manual = (await call<BackupStateDto>('GET', '/backups')).body.files.filter((file) => file.kind !== 'auto').length;
    await prisma.appSettings.update({ where: { id: 1 }, data: { lastAutoBackupAt: null } });

    const start = new Date(2030, 0, 1, 9, 0, 0);
    for (let day = 0; day < 16; day++) {
      const morning = new Date(start.getTime() + day * 86_400_000);
      expect(await runAutoBackupIfDue(morning)).not.toBeNull();
      // Later the same day: nothing new.
      expect(await runAutoBackupIfDue(new Date(morning.getTime() + 5 * 3_600_000))).toBeNull();
    }

    const files = (await call<BackupStateDto>('GET', '/backups')).body.files;
    const auto = files.filter((file) => file.kind === 'auto');
    expect(auto).toHaveLength(AUTO_BACKUPS_KEPT);
    expect(auto[0]!.name).toContain('2030-01-16');
    expect(auto.at(-1)!.name).toContain('2030-01-03');
    expect(files.filter((file) => file.kind !== 'auto')).toHaveLength(manual);
  });
});
