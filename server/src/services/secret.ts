// Encryption for stored secrets (the mail password). The key is a random file in the data folder,
// created on first use, so the database alone does not reveal the password.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../paths.ts';

const VERSION = 'v1';
const KEY_FILE = 'secret.key';

let cached: { dir: string; key: Buffer } | null = null;

/** Forget the cached key, e.g. after a restore replaced the key file. */
export function resetSecretCache(): void {
  cached = null;
}

function key(): Buffer {
  const dir = dataDir();
  if (cached?.dir === dir) return cached.key;
  const file = path.join(dir, KEY_FILE);
  let hex: string;
  try {
    hex = fs.readFileSync(file, 'utf8').trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    fs.mkdirSync(dir, { recursive: true });
    hex = randomBytes(32).toString('hex');
    // "wx": never overwrite a key another process has just written.
    try {
      fs.writeFileSync(file, hex, { flag: 'wx', mode: 0o600 });
    } catch (writeError) {
      if ((writeError as NodeJS.ErrnoException).code !== 'EEXIST') throw writeError;
      hex = fs.readFileSync(file, 'utf8').trim();
    }
  }
  const buffer = Buffer.from(hex, 'hex');
  if (buffer.length !== 32) throw new Error(`${file} is damaged`);
  cached = { dir, key: buffer };
  return buffer;
}

/** AES-256-GCM. Result: "v1:" + base64(iv | tag | ciphertext). */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')}`;
}

/** Null when the value cannot be read (e.g. the key file was replaced). */
export function decryptSecret(stored: string): string | null {
  if (!stored.startsWith(`${VERSION}:`)) return null;
  try {
    const data = Buffer.from(stored.slice(VERSION.length + 1), 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
