import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';
import { asBackgroundJob, trackRequests, waitForIdle } from './inflight.ts';

type FakeResponse = EventEmitter & { writableEnded: boolean };

/** A stand-in response: the events trackRequests listens to, and whether the handler has answered. */
const fakeResponse = (): FakeResponse => Object.assign(new EventEmitter(), { writableEnded: false });
const track = (res: FakeResponse) => trackRequests({} as Request, res as unknown as Response, () => {});
const answer = (res: FakeResponse) => {
  res.writableEnded = true;
  res.emit('finish');
};

describe('waiting for running work before a restore', () => {
  it('waits for other requests, not for the restore request itself', async () => {
    const restore = fakeResponse();
    const pdf = fakeResponse();
    track(restore);
    track(pdf);
    expect(await waitForIdle(restore as unknown as Response, 100)).toBe(false);

    setTimeout(() => answer(pdf), 50);
    expect(await waitForIdle(restore as unknown as Response, 2000)).toBe(true);
    answer(restore);
    expect(await waitForIdle(undefined, 10)).toBe(true);
  });

  it('keeps waiting for a handler whose browser left, until the handler answers', async () => {
    const mail = fakeResponse();
    track(mail);
    // The user reloaded the page: the connection closes, the mail is still being sent.
    mail.emit('close');
    expect(await waitForIdle(undefined, 100)).toBe(false);
    mail.writableEnded = true; // the handler finished and answered into the closed connection
    expect(await waitForIdle(undefined, 100)).toBe(true);
  });

  it('waits for a background job such as the automatic backup', async () => {
    let finish!: () => void;
    const job = asBackgroundJob(() => new Promise<void>((resolve) => (finish = resolve)));
    expect(await waitForIdle(undefined, 100)).toBe(false);
    finish();
    await job;
    expect(await waitForIdle(undefined, 100)).toBe(true);
  });
});
