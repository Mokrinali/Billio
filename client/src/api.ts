import type { ApiErrorBody, RsPinRequiredBody } from '@billio/shared';

/** An error with a message ready to show to the user. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly field?: string,
    /** The full error reply, for errors that carry extra data. */
    public readonly body?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const UNREACHABLE = 'სერვერთან კავშირი ვერ დამყარდა. შეამოწმე, რომ პროგრამა გაშვებულია.';

/**
 * Asks the user for the SMS code RS sent and hands it to the server. Resolves true when the code
 * was accepted (the request is then sent again), false when the user gave up.
 */
export type RsPinHandler = (body: RsPinRequiredBody) => Promise<boolean>;

let rsPinHandler: RsPinHandler | null = null;

/** Registered by the app-wide SMS code dialog; null removes it. */
export function setRsPinHandler(handler: RsPinHandler | null): void {
  rsPinHandler = handler;
}

function isRsPinRequired(status: number, data: unknown): data is RsPinRequiredBody {
  return status === 428 && typeof data === 'object' && data !== null && (data as RsPinRequiredBody).rsPinRequired === true;
}

async function request<T>(
  method: string,
  url: string,
  body?: BodyInit,
  contentType?: string,
  pinAsked = false,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api' + url, {
      method,
      body,
      headers: contentType ? { 'Content-Type': contentType } : undefined,
    });
  } catch {
    throw new ApiError(UNREACHABLE, 0);
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Non-JSON answer (e.g. the server is down behind the dev proxy).
  }
  // RS wants the SMS code first: ask for it once, then repeat the same request. Sending the code
  // itself never asks again, so a wrong code comes back as an ordinary error.
  if (isRsPinRequired(response.status, data) && rsPinHandler && !pinAsked && !url.endsWith('/rs/pin')) {
    if (await rsPinHandler(data)) return request<T>(method, url, body, contentType, true);
  }
  if (!response.ok) {
    // The dev proxy answers 500/502/504 with no JSON when the Billio server is not running.
    if (data === null && response.status >= 500) throw new ApiError(UNREACHABLE, 0);
    const error = data as Partial<ApiErrorBody> | null;
    throw new ApiError(
      error?.error ?? 'შეცდომა. სცადე თავიდან.',
      response.status,
      error?.field,
      (data ?? undefined) as Record<string, unknown> | undefined,
    );
  }
  return data as T;
}

const json = (value: unknown) => JSON.stringify(value);

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body: unknown) => request<T>('POST', url, json(body), 'application/json'),
  patch: <T>(url: string, body: unknown) => request<T>('PATCH', url, json(body), 'application/json'),
  put: <T>(url: string, body: unknown) => request<T>('PUT', url, json(body), 'application/json'),
  delete: <T = void>(url: string) => request<T>('DELETE', url),
  /** Sends a file as the request body (PUT for replacing an image, POST for reading an import file). */
  upload: <T>(url: string, file: File, method: 'PUT' | 'POST' = 'PUT') =>
    request<T>(method, url, file, file.type || 'application/octet-stream'),
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'შეცდომა. სცადე თავიდან.';
}
