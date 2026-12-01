import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll } from 'vitest';
import { createApp } from '../app.ts';
import { prisma } from '../db.ts';

export interface ApiResult<T> {
  status: number;
  body: T;
}

/**
 * Starts the API on a free port for one test file, with an empty database.
 * Returns `call` for requests and `origin` for fetching non-API URLs.
 */
export function useTestApi() {
  let server: Server;
  const state = { base: '', origin: '' };

  beforeAll(async () => {
    await resetDatabase();
    server = createApp().listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    state.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    state.base = state.origin + '/api';
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
  });

  async function call<T = unknown>(method: string, url: string, body?: unknown): Promise<ApiResult<T>> {
    const isBinary = body instanceof Uint8Array;
    const response = await fetch(state.base + url, {
      method,
      headers:
        body === undefined ? undefined : { 'Content-Type': isBinary ? 'application/octet-stream' : 'application/json' },
      body: body === undefined ? undefined : isBinary ? body : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as T };
  }

  return { call, state };
}

/** Deletes all rows. Companies cascade to everything they own; acts go first because they protect their invoice. */
export async function resetDatabase(): Promise<void> {
  await prisma.act.deleteMany();
  await prisma.company.deleteMany();
  await prisma.appSettings.deleteMany();
}
