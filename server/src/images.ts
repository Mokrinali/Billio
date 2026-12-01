import fs from 'node:fs/promises';
import path from 'node:path';
import type { ImageKind } from '@billio/shared';
import { HttpError } from './http.ts';
import { uploadsDir } from './paths.ts';

export type ImageExtension = 'png' | 'jpg' | 'svg';

/** Detects PNG, JPEG or SVG from the file contents, not from its name. */
export function detectImageType(data: Buffer): ImageExtension | null {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'png';
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'jpg';
  }
  const head = data.subarray(0, 1024).toString('utf8').replace(/^﻿/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) {
    return 'svg';
  }
  return null;
}

/** Relative path of a stored image, e.g. "company-3/logo-1733050000000.png". */
const STORED_PATH = /^company-\d+\/(logo|signature|stamp)-\d+\.(png|jpg|svg)$/;

export function isStoredImagePath(relative: string): boolean {
  return STORED_PATH.test(relative);
}

export function imageUrl(relative: string | null): string | null {
  return relative ? `/api/files/${relative}` : null;
}

export async function saveImage(companyId: number, kind: ImageKind, data: Buffer): Promise<string> {
  const type = detectImageType(data);
  if (!type) throw new HttpError(400, 'ფაილი უნდა იყოს PNG, JPG ან SVG სურათი');
  const relative = `company-${companyId}/${kind}-${Date.now()}.${type}`;
  const absolute = path.join(uploadsDir(), relative);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, data);
  return relative;
}

export async function deleteImage(relative: string | null): Promise<void> {
  if (!relative || !isStoredImagePath(relative)) return;
  await fs.rm(path.join(uploadsDir(), relative), { force: true });
}

export async function deleteCompanyImages(companyId: number): Promise<void> {
  await fs.rm(path.join(uploadsDir(), `company-${companyId}`), { recursive: true, force: true });
}
