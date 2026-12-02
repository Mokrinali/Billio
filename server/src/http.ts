import type { ErrorRequestHandler } from 'express';
import { z } from 'zod';

/** An error with a message the user can read (Georgian) and an HTTP status. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly field?: string,
    /** Extra JSON fields sent with the error, e.g. the conflicting record. */
    public readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} ვერ მოიძებნა`);

/** Validates input with a zod schema; the first problem becomes a 400 with its field name. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(wellFormed(input));
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue?.path.join('.') || undefined;
  if (issue?.code === 'unrecognized_keys') {
    throw new HttpError(400, `უცნობი ველი: ${issue.keys.join(', ')}`);
  }
  throw new HttpError(400, issue?.message ?? 'არასწორი მონაცემები', field);
}

/**
 * Replaces broken characters (a lone half of an emoji, e.g. from a paste cut short) with U+FFFD.
 * The database refuses such text, which would otherwise end as a server error.
 */
function wellFormed(value: unknown): unknown {
  if (typeof value === 'string') return value.toWellFormed();
  if (Array.isArray(value)) return value.map(wellFormed);
  if (value && typeof value === 'object' && !Buffer.isBuffer(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, wellFormed(item)]));
  }
  return value;
}

/** Parses a positive integer id from a route parameter. */
export function idParam(value: unknown): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'არასწორი იდენტიფიკატორი');
  return id;
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ ...error.extra, error: error.message, field: error.field });
    return;
  }
  if (error?.type === 'entity.too.large') {
    // Each route has its own limit (an image, a backup, an import), so name the one that was hit.
    const limitMb = typeof error.limit === 'number' ? Math.max(1, Math.round(error.limit / (1024 * 1024))) : null;
    res.status(413).json({ error: `ფაილი ან მონაცემები ძალიან დიდია.${limitMb ? ` მაქსიმუმ ${limitMb} მბ.` : ''}` });
    return;
  }
  if (error?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'არასწორი მონაცემები' });
    return;
  }
  // Other request errors from Express itself (a malformed address, an unsupported encoding):
  // the request is wrong, not the server.
  const status = typeof error?.status === 'number' ? error.status : typeof error?.statusCode === 'number' ? error.statusCode : 500;
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: 'არასწორი მოთხოვნა' });
    return;
  }
  console.error(error);
  res.status(500).json({ error: 'სერვერის შეცდომა. სცადე თავიდან.' });
};
