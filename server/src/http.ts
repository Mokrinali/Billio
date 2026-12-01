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
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue?.path.join('.') || undefined;
  if (issue?.code === 'unrecognized_keys') {
    throw new HttpError(400, `უცნობი ველი: ${issue.keys.join(', ')}`);
  }
  throw new HttpError(400, issue?.message ?? 'არასწორი მონაცემები', field);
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
    res.status(413).json({ error: 'ფაილი ძალიან დიდია. მაქსიმუმ 2 მბ.' });
    return;
  }
  if (error?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'არასწორი მონაცემები' });
    return;
  }
  console.error(error);
  res.status(500).json({ error: 'სერვერის შეცდომა. სცადე თავიდან.' });
};
