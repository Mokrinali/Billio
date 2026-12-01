import type { ApiErrorBody } from '@billio/shared';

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

async function request<T>(method: string, url: string, body?: BodyInit, contentType?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api' + url, {
      method,
      body,
      headers: contentType ? { 'Content-Type': contentType } : undefined,
    });
  } catch {
    throw new ApiError('სერვერთან კავშირი ვერ დამყარდა. შეამოწმე, რომ პროგრამა გაშვებულია.', 0);
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Non-JSON answer (e.g. the server is down behind the dev proxy).
  }
  if (!response.ok) {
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
